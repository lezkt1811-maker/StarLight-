/* Opens Lilith over the page, so a visitor never loses the chart they made.
   Used by index.html and lilith.html. Nothing from her page loads until someone taps a button.
   Any element with data-lilith opens her; data-lilith="shift", "house" or "pdf" also asks that question.
   Without JavaScript those links simply open her own page. */
(function(){
  "use strict";
  var HOME = "https://lezkt1811-maker.github.io/Lilith-ai/public/";
  var box = null, frame = null, opener = null;

  var css = document.createElement("style");
  css.textContent =
    ".sc13-lil-box{position:fixed;left:0;right:0;top:0;height:100%;z-index:2147483000;display:flex;flex-direction:column;background:#0c0503;overscroll-behavior:contain;}" +
    ".sc13-lil-bar{flex:none;display:flex;align-items:center;gap:8px;padding:4px 8px 4px 14px;background:#000;border-bottom:1px solid rgba(0,240,255,.6);color:#fff;font:800 14px Raleway,Arial,sans-serif;}" +
    ".sc13-lil-bar b{flex:1;font-weight:900;}" +
    ".sc13-lil-bar a,.sc13-lil-bar button{min-height:44px;min-width:44px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center;background:none;border:0;color:#78FAFF;font:800 13px Raleway,Arial,sans-serif;text-decoration:none;cursor:pointer;}" +
    ".sc13-lil-bar button{font-size:20px;color:#fff;}" +
    ".sc13-lil-bar a:focus-visible,.sc13-lil-bar button:focus-visible{outline:2px solid #00F0FF;outline-offset:-3px;}" +
    ".sc13-lil-frame{flex:1;min-height:0;width:100%;border:0;background:#0c0503;}" +
    "@media(min-width:760px){.sc13-lil-box{left:auto;right:18px;top:auto;bottom:18px;width:460px;height:min(800px,calc(100% - 36px));border:1px solid rgba(0,240,255,.7);border-radius:16px;overflow:hidden;box-shadow:0 0 40px rgba(0,0,0,.9),0 0 26px rgba(0,240,255,.4);}}";
  document.head.appendChild(css);

  /* When the phone's keyboard opens, shrink to the part still showing, so it never covers the send button. */
  function fit(){
    var v = window.visualViewport;
    if(!box) return;
    if(!v || window.innerWidth >= 760){ box.style.top = box.style.height = ""; return; }
    box.style.top = v.offsetTop + "px";
    box.style.height = v.height + "px";
  }

  function open(start, from){
    if(box) return;
    opener = from || null;
    box = document.createElement("div");
    box.className = "sc13-lil-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Talk to Lilith");
    var query = "?embed=1" + (start ? "&start=" + encodeURIComponent(start) : "");
    var bar = document.createElement("div");
    bar.className = "sc13-lil-bar";
    bar.innerHTML = '<b>Lilith &middot; AI</b><a target="_blank" rel="noopener">Full page &#8599;</a><button type="button" aria-label="Close Lilith">&#10005;</button>';
    bar.querySelector("a").href = HOME;
    bar.querySelector("a").addEventListener("click", function(){ setTimeout(back, 0); });
    bar.querySelector("button").addEventListener("click", back);
    frame = document.createElement("iframe");
    frame.className = "sc13-lil-frame";
    frame.title = "Lilith, the AI chatbot";
    frame.allow = "autoplay; microphone; camera; clipboard-write";
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.src = HOME + query;
    box.appendChild(bar);
    box.appendChild(frame);
    document.body.appendChild(box);
    fit();
    bar.querySelector("button").focus({preventScroll:true});
    /* the phone's Back button closes her instead of leaving the site */
    try{ history.pushState({sc13Lilith:1}, ""); }catch(e){}
    try{ if(typeof gtag === "function") gtag("event", "lilith_opened", {question: start || "none"}); }catch(e){}
  }
  function close(){
    if(!box) return;
    box.remove(); /* this also ends the call and stops her voice */
    box = frame = null;
    if(opener) opener.focus({preventScroll:true});
  }
  var then = null; /* where to go once she has closed */
  function back(){
    if(history.state && history.state.sc13Lilith) history.back(); /* closes her in popstate */
    else { close(); arrive(); }
  }
  function arrive(){
    var go = then, wheel = charted && document.getElementById("wheelBox"); then = null; charted = false;
    if(go) go(); else if(wheel){ wheel.style.scrollMarginTop = "52px"; wheel.scrollIntoView({block:"start"}); }
  }

  window.addEventListener("popstate", function(){ if(box){ close(); setTimeout(arrive, 80); } }); /* after the browser puts the scroll position back */
  document.addEventListener("keydown", function(e){ if(e.key === "Escape" && box) back(); });
  if(window.visualViewport){
    visualViewport.addEventListener("resize", fit);
    visualViewport.addEventListener("scroll", fit);
  }
  window.addEventListener("resize", fit);

  /* She made a chart on this page: closing her goes to it. */
  var charted = false;
  window.addEventListener("sc13-lilith-chart", function(){ charted = true; });

  /* On a page without the calculator (/lilith), a hidden copy of the homepage makes her charts. */
  var calc = null, asking = [];
  function relay(m){
    if(calc){ if(calc.ready) calc.contentWindow.postMessage(m, location.origin); else asking.push(m); return; }
    calc = document.createElement("iframe");
    calc.title = "Star Chart 13 calculator";
    calc.tabIndex = -1;
    calc.setAttribute("aria-hidden", "true");
    calc.style.cssText = "position:fixed;left:0;top:0;width:900px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    asking.push(m);
    calc.src = "/?for=lilith";
    document.body.appendChild(calc);
  }
  window.addEventListener("message", function(e){
    var m = e.data || {};
    if(frame && e.source === frame.contentWindow && e.origin === new URL(HOME).origin){
      if(m.lilith === "make-chart" && !document.getElementById("sc13BirthForm")) relay(m);
    } else if(calc && e.source === calc.contentWindow && e.origin === location.origin){
      if(m.lilith === "ready"){ calc.ready = true; asking.splice(0).forEach(relay); }
      else if(m.lilith === "chart" && frame) frame.contentWindow.postMessage(m, new URL(HOME).origin);
    }
  });

  /* Her own links to this site: close her and go there on this page. Only her page is listened to. */
  window.addEventListener("message", function(e){
    if(!frame || e.source !== frame.contentWindow || e.origin !== new URL(HOME).origin) return;
    if(!e.data || e.data.lilith !== "go") return;
    var reading = e.data.to === "#sc13ReadingProduct";
    then = function(){ reading ? goToReading() : goToChart(); };
    back();
  });

  function goToChart(){
    var form = document.getElementById("sc13BirthForm");
    if(!form){ location.href = "/#sc13BirthForm"; return; }
    var calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    form.scrollIntoView({behavior: calm ? "auto" : "smooth", block:"start"});
  }
  /* The $25 reading is written from a chart, so checkout appears only after one is made. */
  function goToReading(){
    var offer = document.getElementById("sc13ReadingProduct");
    if(!offer){ location.href = "/#sc13ReadingProduct"; return; }
    if(getComputedStyle(offer).display !== "none"){ offer.scrollIntoView({behavior:"smooth", block:"start"}); return; }
    goToChart();
    if(typeof setSt === "function") setSt("\u2B07\uFE0F Make your free chart first. The $25 reading and checkout appear right below it.", "st-wait");
  }

  document.addEventListener("click", function(e){
    var el = e.target.closest ? e.target.closest("[data-lilith],[data-go]") : null;
    if(!el || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    if(el.hasAttribute("data-lilith")) open(el.getAttribute("data-lilith"), el);
    else if(el.getAttribute("data-go") === "reading"){ try{ sc13Count("offer_click"); }catch(err){} goToReading(); }
    else goToChart();
  });
})();
