/* Spin-wheel pickers for the birth date and birth time (Month / Day / Year, and Hour / Minute / AM-PM).
   They only fill in the form's own fields through setDateUI() and setTimeUI(). No chart math lives here.
   If this file doesn't load, the form keeps its normal date and time boxes. */
(function(){
  "use strict";
  var date = document.getElementById("iDate"), time = document.getElementById("iTimePick"), noTime = document.getElementById("sc13NoTime");
  if(!date || !time || !window.HTMLDialogElement || typeof setDateUI !== "function" || typeof setTimeUI !== "function") return;
  var ROW = 46, MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function two(n){ return String(n).padStart(2, "0"); }
  function make(tag, cls, text){ var e = document.createElement(tag); if(cls) e.className = cls; if(text != null) e.textContent = text; return e; }
  function range(a, b, f){ var r = []; for(var i = a; i <= b; i++) r.push(f ? f(i) : String(i)); return r; }

  function Wheel(name, items, changed){
    var box = make("div", "sc13-spin"), list = make("div", "sc13-spin-list"), self = {box:box, list:list}, last = -1, frame = 0, typed = "", typedAt = 0;
    var rows = items.map(function(t, i){ var r = make("div", "sc13-spin-row", t); r.onclick = function(){ self.go(i, true); }; list.appendChild(r); return r; });
    var count = rows.length;
    list.tabIndex = 0;
    list.setAttribute("role", "spinbutton"); list.setAttribute("aria-label", name);
    list.setAttribute("aria-valuemin", 0); list.setAttribute("aria-valuemax", count - 1);
    box.appendChild(list);
    self.at = function(){ return Math.max(0, Math.min(count - 1, Math.round(list.scrollTop / ROW))); };
    self.go = function(i, smooth){ i = Math.max(0, Math.min(count - 1, i)); list.scrollTo({top:i * ROW, behavior:smooth && !still ? "smooth" : "instant"}); if(!smooth) paint(); };
    self.limit = function(n){ if(n === count) return; count = n; rows.forEach(function(r, i){ r.hidden = i >= n; }); list.setAttribute("aria-valuemax", n - 1); if(list.scrollTop > (n - 1) * ROW) list.scrollTop = (n - 1) * ROW; paint(); };
    function paint(){
      frame = 0;
      var pos = list.scrollTop / ROW, now = self.at();
      for(var i = Math.max(0, now - 4); i <= Math.min(count - 1, now + 4); i++){
        var off = i - pos, far = Math.min(3, Math.abs(off));
        rows[i].style.transform = "perspective(420px) rotateX(" + (-off * 21) + "deg) scale(" + (1 - far * .07) + ")";
        rows[i].style.opacity = 1 - far * .27;
      }
      if(now === last) return;
      if(rows[last]) rows[last].classList.remove("on");
      rows[now].classList.add("on"); last = now;
      list.setAttribute("aria-valuenow", now); list.setAttribute("aria-valuetext", items[now]);
      changed();
    }
    list.addEventListener("scroll", function(){ if(!frame) frame = requestAnimationFrame(paint); }, {passive:true});
    list.addEventListener("keydown", function(e){
      var step = {ArrowDown:1, ArrowUp:-1, PageDown:10, PageUp:-10}[e.key];
      if(step) self.go(self.at() + step);
      else if(e.key === "Home") self.go(0);
      else if(e.key === "End") self.go(count - 1);
      else if(/^[0-9a-z]$/i.test(e.key) && !e.ctrlKey && !e.metaKey){
        typed = (e.timeStamp - typedAt < 1200 ? typed : "") + e.key.toLowerCase(); typedAt = e.timeStamp;
        var hit = items.findIndex(function(t){ t = t.toLowerCase(); return t === typed || t === "0" + typed; });
        if(hit < 0) hit = items.findIndex(function(t){ return t.toLowerCase().indexOf(typed) === 0; });
        if(hit >= 0 && hit < count) self.go(hit);
      } else return;
      e.preventDefault();
    });
    return self;
  }

  function Sheet(title, names, lists, say, done){
    var d = make("dialog", "sc13-sheet"), head = make("div", "sc13-sheet-title", title), big = make("div", "sc13-sheet-now"), cols = make("div", "sc13-sheet-cols"), ok = make("button", "sc13-sheet-ok", "DONE"), no = make("button", "sc13-sheet-no", "Cancel");
    big.setAttribute("aria-live", "polite"); d.setAttribute("aria-label", title); ok.type = no.type = "button";
    var ready = false;
    function changed(){ if(ready) big.textContent = say(wheels); }
    var wheels = lists.map(function(l, i){ var w = Wheel(names[i], l, changed), c = make("div", "sc13-sheet-col"); c.appendChild(make("div", "sc13-sheet-name", names[i])); c.appendChild(w.box); cols.appendChild(c); return w; });
    [head, big, make("div", "sc13-sheet-tip", "Spin each wheel up or down"), cols, ok, no].forEach(function(e){ d.appendChild(e); });
    ok.onclick = function(){ if(done(wheels) !== false) d.close(); };
    no.onclick = function(){ d.close(); };
    d.addEventListener("click", function(e){ if(e.target === d) d.close(); });
    document.body.appendChild(d);
    return {wheels:wheels, open:function(at){ d.showModal(); ready = false; at.forEach(function(n, i){ wheels[i].limit(lists[i].length); wheels[i].go(n); }); ready = true; changed(); wheels[0].list.focus({preventScroll:true}); }};
  }

  function picker(input, empty){
    var b = make("button", "sc13-pick sc13-big"), t = make("span"); b.type = "button"; b.id = input.id + "Btn"; b.appendChild(t); b.appendChild(make("i", "", "\u25BE")); b.lastChild.setAttribute("aria-hidden", "true");
    var label = document.querySelector('label[for="' + input.id + '"]');
    if(label){ label.htmlFor = b.id; label.id = label.id || input.id + "Label"; t.id = b.id + "Text"; b.setAttribute("aria-labelledby", label.id + " " + t.id); }
    b.show = function(text){ t.textContent = text || empty; b.classList.toggle("set", !!text); };
    return b;
  }

  var today = new Date(), year = today.getFullYear();
  function dayText(y, m, d){ return MONTHS[m - 1] + " " + d + ", " + y; }
  function clock(h, m){ return (h % 12 || 12) + ":" + two(m) + (h < 12 ? " AM" : " PM"); }

  var dateBtn = picker(date, "Tap to pick your birthday");
  var dateSheet = Sheet("Your birthday", ["Month","Day","Year"], [MONTHS, range(1, 31), range(1900, year)], function(w){
    var m = w[0].at() + 1, y = 1900 + w[2].at(), now = y === year;
    w[0].limit(now ? today.getMonth() + 1 : 12);
    m = w[0].at() + 1;
    w[1].limit(now && m === today.getMonth() + 1 ? today.getDate() : new Date(y, m, 0).getDate());
    return dayText(y, m, w[1].at() + 1);
  }, function(w){ setDateUI((1900 + w[2].at()) + "-" + two(w[0].at() + 1) + "-" + two(w[1].at() + 1)); });
  dateBtn.onclick = function(){
    var p = (date.value || "1990-06-15").split("-").map(Number);
    dateSheet.open([p[1] - 1, p[2] - 1, p[0] - 1900]);
  };

  var timeBtn = picker(time, "Tap to pick your birth time");
  var timeSheet = Sheet("Your birth time", ["Hour","Minute","AM or PM"], [range(1, 12), range(0, 59, two), ["AM","PM"]], function(w){
    return clock((w[0].at() + 1) % 12 + w[2].at() * 12, w[1].at());
  }, function(w){ setTimeUI(two((w[0].at() + 1) % 12 + w[2].at() * 12) + ":" + two(w[1].at())); });
  timeBtn.onclick = function(){
    var p = (time.value || "12:00").split(":").map(Number);
    timeSheet.open([(p[0] % 12 || 12) - 1, p[1], p[0] < 12 ? 0 : 1]);
  };

  function paintDate(){ var p = date.value.split("-").map(Number); dateBtn.show(date.value ? dayText(p[0], p[1], p[2]) : ""); }
  function paintTime(){ var p = time.value.split(":").map(Number); timeBtn.show(time.value ? clock(p[0], p[1]) : ""); timeBtn.disabled = !!(noTime && noTime.checked); }
  /* everything that fills in or clears the form goes through these three */
  [["setDateUI", paintDate], ["setTimeUI", paintTime], ["sc13NoTimeToggle", paintTime]].forEach(function(x){
    var old = window[x[0]]; if(typeof old !== "function") return;
    window[x[0]] = function(){ var r = old.apply(this, arguments); x[1](); return r; };
  });

  date.style.display = "none"; date.after(dateBtn);
  var row = time.closest(".sc13-timerow"); row.style.display = "none"; row.after(timeBtn);
  paintDate(); paintTime();
})();
