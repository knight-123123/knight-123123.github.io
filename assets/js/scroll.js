/* ==========================================================================
   滚动行为：首屏整屏锁定 + 全站平滑滚动
   - 首屏（.hero）占满一屏，滚轮只会把它整体推走 / 整体拉回，不能停在半屏
   - 首屏之后是完全自由的平滑滚动（Lenis，MIT，见 lenis.LICENSE.txt）
   - 触屏设备没有滚轮，改用「松手后吸附」：滑进首屏就被吸到一端，
     同样不会停在半屏，手感是一格一格地翻
   - prefers-reduced-motion：全部交还原生滚动，不做任何拦截
   ========================================================================== */
(function () {
  "use strict";

  var hero = document.querySelector(".hero");
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var fine = window.matchMedia("(pointer: fine)");
  var coarse = window.matchMedia("(pointer: coarse)");

  var lenis = null;
  var latched = false;
  var latchTimer = null;
  var heroEnd = 0;
  var heroFits = false;

  /* 触屏吸附用的状态 */
  var touching = false;
  var snapping = false;
  var snapTimer = null;
  var touchDir = 0;
  var lastY = 0;
  var tweenToken = 0;
  var holdUntil = 0; /* 程序化的滚动（锚点、回顶）刚发生时，别被吸附打断 */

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
    holdUntil = Date.now() + 1500;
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

  /* ==========================================================================
     触屏：没有滚轮，就用「滑完吸附」做出同样的整屏翻转感
     - 手指滑动期间完全交给原生滚动，跟随手指、不抢控制权
     - 松手（含惯性停下）后，只要停在首屏内部，就吸到 0 或 heroEnd
     - 往回收的方向滑，一律吸回顶部；往下滑则过半程翻到内容
     ========================================================================== */

  function tweenTo(y, duration, onDone) {
    var from = window.pageYOffset;
    var dist = y - from;
    var token = ++tweenToken;
    var root = document.documentElement;
    /* html 上有 scroll-behavior:smooth，逐帧 scrollTo 会被它再动画一次，
       这里临时关掉，让 tween 自己掌握每一帧 */
    var prevBehavior = root.style.scrollBehavior;

    function finish() {
      root.style.scrollBehavior = prevBehavior;
      if (onDone) onDone();
    }

    if (Math.abs(dist) < 1) {
      finish();
      return;
    }

    root.style.scrollBehavior = "auto";

    var start = 0;

    function step(now) {
      if (token !== tweenToken) {
        /* 被新的手势打断：还原样式，别把页面留在 auto 上 */
        root.style.scrollBehavior = prevBehavior;
        return;
      }
      if (!start) start = now;
      var p = Math.min(1, (now - start) / duration);
      window.scrollTo(0, from + dist * easeInOutCubic(p));
      if (p < 1) {
        window.requestAnimationFrame(step);
      } else {
        finish();
      }
    }

    window.requestAnimationFrame(step);
  }

  function armSnap() {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(trySnap, 110);
  }

  function trySnap() {
    if (snapping || touching) return;
    if (Date.now() < holdUntil) return;

    measure();
    if (!heroFits || heroEnd < 2) return;

    var y = window.pageYOffset;
    if (y <= 2 || y >= heroEnd - 2) return; /* 已经在某一端，不用管 */

    var target;
    if (touchDir < 0) {
      target = 0; /* 正在往上收回首屏：直接回顶 */
    } else {
      target = y > heroEnd * 0.42 ? heroEnd : 0;
    }

    snapping = true;
    tweenTo(target, 0.42, function () {
      snapping = false;
    });
  }

  function onTouchScroll() {
    var y = window.pageYOffset;
    var delta = y - lastY;
    if (Math.abs(delta) > 3) touchDir = delta > 0 ? 1 : -1;
    lastY = y;
    if (snapping) return; /* 吸附动画自己的滚动，不用再排一次队 */
    armSnap();
  }

  function onTouchStart() {
    touching = true;
    snapping = false;
    tweenToken++; /* 打断正在跑的吸附 */
    clearTimeout(snapTimer);
    lastY = window.pageYOffset;
    touchDir = 0;
  }

  function onTouchEnd() {
    touching = false;
    armSnap();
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

    /* 点击锚点属于「程序化滚动」：这段时间里不要触发吸附 */
    holdUntil = Date.now() + 1500;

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
    } else if (!reduce.matches && coarse.matches) {
      /* 触屏：原生滚动 + 松手吸附 */
      lastY = window.pageYOffset;
      window.addEventListener("scroll", onTouchScroll, { passive: true });
      window.addEventListener("touchstart", onTouchStart, { passive: true });
      window.addEventListener("touchend", onTouchEnd, { passive: true });
      window.addEventListener("touchcancel", onTouchEnd, { passive: true });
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
          mode: lenis ? "wheel" : coarse.matches ? "touch" : "native",
          latched: latched,
          snapping: snapping,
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
