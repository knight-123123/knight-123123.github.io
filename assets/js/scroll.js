/* ==========================================================================
   滚动行为：首屏整屏锁定 + 全站平滑滚动
   - 首屏（.hero）占满一屏，滚轮只会把它整体推走 / 整体拉回，不能停在半屏
   - 首屏之后是完全自由的平滑滚动（Lenis，MIT，见 lenis.LICENSE.txt）
   - 触屏设备与 prefers-reduced-motion 直接回到原生滚动，不做任何拦截
   ========================================================================== */
(function () {
  "use strict";

  var hero = document.querySelector(".hero");
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var fine = window.matchMedia("(pointer: fine)");

  var lenis = null;
  var latched = false;
  var latchTimer = null;
  var heroEnd = 0;
  var heroFits = false;

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function measure() {
    if (!hero) {
      heroEnd = 0;
      heroFits = false;
      return;
    }
    var r = hero.getBoundingClientRect();
    heroEnd = r.top + window.scrollY + r.height;
    /* 首屏比视口还高（窄屏堆叠）时不做锁定，否则一下会跳过一屏多 */
    heroFits = r.height > 0 && r.height <= window.innerHeight + 4;
  }

  function jumpTo(y, duration, onDone) {
    if (lenis) {
      lenis.scrollTo(y, {
        duration: duration || 0.85,
        easing: easeInOutCubic,
        lock: true,
        force: true,
        onComplete: onDone,
      });
      return;
    }
    window.scrollTo({ top: y, behavior: reduce.matches ? "auto" : "smooth" });
    if (onDone) setTimeout(onDone, 400);
  }

  function release() {
    latched = false;
    clearTimeout(latchTimer);
    latchTimer = null;
  }

  function latchTo(target) {
    latched = true;
    clearTimeout(latchTimer);
    /* 兜底：动画被打断时也要解锁，不能让页面卡住 */
    latchTimer = setTimeout(release, 1600);
    jumpTo(target, 0.85, release);
  }

  /* —— 首屏：滚轮只用来「翻过」或「翻回」一整屏 —— */
  function onWheel(event) {
    if (!lenis || !heroFits || event.ctrlKey) return;

    /* 锁定期间把滚轮整个吞掉，连 Lenis 也不许接（否则惯性会顶回去） */
    if (latched) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    /* 用 Lenis 的目标位置做预判：一次滚轮会把我们带进首屏时，直接整屏翻回去 */
    var cur =
      typeof lenis.targetScroll === "number" ? lenis.targetScroll : window.scrollY;
    var delta = event.deltaY * (lenis.options.wheelMultiplier || 1);
    var down = delta > 0;
    var next = cur + delta;

    if (down && cur < heroEnd - 2) {
      event.preventDefault();
      event.stopPropagation();
      latchTo(heroEnd);
    } else if (!down && cur > 2 && next < heroEnd - 2) {
      event.preventDefault();
      event.stopPropagation();
      latchTo(0);
    }
  }

  /* —— 锚点：目录、向下浏览、脚注等统一走平滑滚动 —— */
  function onClick(event) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    var link = event.target.closest ? event.target.closest('a[href^="#"]') : null;
    if (!link) return;

    var href = link.getAttribute("href");
    if (!href || href === "#") return;

    var target = document.getElementById(href.slice(1));
    if (!target) return;

    event.preventDefault();

    if (lenis) {
      lenis.scrollTo(target, { duration: 0.9, easing: easeInOutCubic, force: true });
    } else {
      target.scrollIntoView({
        behavior: reduce.matches ? "auto" : "smooth",
        block: "start",
      });
    }

    if (history.replaceState) history.replaceState(null, "", href);
  }

  function boot() {
    measure();

    var smooth = !reduce.matches && fine.matches && !!window.Lenis;

    if (smooth) {
      /* 先挂监听再实例化：capture 阶段保证先于 Lenis 的 window 监听执行 */
      document.addEventListener("wheel", onWheel, {
        capture: true,
        passive: false,
      });

      lenis = new window.Lenis({
        lerp: 0.09,
        wheelMultiplier: 1,
        smoothWheel: true,
        syncTouch: false,
        anchors: false,
        autoRaf: false,
      });

      var raf = function (time) {
        lenis.raf(time);
        window.requestAnimationFrame(raf);
      };
      window.requestAnimationFrame(raf);
    }

    document.addEventListener("click", onClick, false);

    window.addEventListener("resize", function () {
      if (lenis) lenis.resize();
      measure();
    });

    window.addEventListener("load", function () {
      if (lenis) lenis.resize();
      measure();
    });

    /* 供页面内其它脚本调用（回到顶部等） */
    window.siteScroll = {
      to: function (y) {
        jumpTo(y, 0.8);
      },
      refresh: measure,
      state: function () {
        return {
          latched: latched,
          heroEnd: heroEnd,
          heroFits: heroFits,
          target: lenis ? lenis.targetScroll : null,
        };
      },
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
