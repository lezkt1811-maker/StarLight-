/* Lilith's "Make my chart": fills in this page's own form, makes the chart the normal way, and hands Lilith
   the planet list and a picture of the wheel. No chart math lives here.
   She asks from inside this page (lilith-embed.js), or from her own page, which opens a hidden /?for=lilith. */
(function(){
  "use strict";
  var HERS = "https://lezkt1811-maker.github.io";
  var NAMES = {NorthNode:"North Node", SouthNode:"South Node", BlackMoonLilith:"Black Moon Lilith", PartOfFortune:"Part of Fortune", PartOfSpirit:"Part of Spirit", MC:"Midheaven"};
  var busy = Promise.resolve();
  function el(id){ return document.getElementById(id); }
  function wait(ms){ return new Promise(function(ok){ setTimeout(ok, ms); }); }

  /* The birth city's time zone. If it can't be found we stop: a guess would put the Rising sign and houses in the wrong place. */
  async function zoneOf(lat, lon){
    for(var i = 0; i < 2; i++){
      try{
        var r = await fetch("https://timeapi.io/api/timezone/coordinate?latitude=" + lat + "&longitude=" + lon);
        var z = (await r.json()).timeZone;
        if(z){ new Intl.DateTimeFormat("en-US", {timeZone:z}); return z; }
      }catch(e){}
      await wait(1200);
    }
    throw new Error("I couldn't look up that city's time zone just now. Wait a moment and try again.");
  }

  async function make(b){
    if(!/^(19|20)\d\d-\d\d-\d\d$/.test(b.date) || !/^(\d\d:\d\d)?$/.test(b.time) || !isFinite(b.lat) || !isFinite(b.lon)) throw new Error("Check the birth date, time and city.");
    for(var i = 0; i < 40 && !window.Astronomy; i++) await wait(250);
    var zone = "";
    try{ if(b.zone){ new Intl.DateTimeFormat("en-US", {timeZone:b.zone}); zone = b.zone; } }catch(e){}
    zone = zone || await zoneOf(+b.lat, +b.lon);
    clearAll();
    setDateUI(b.date);
    setTimeUI(b.time);
    el("cityInput").value = String(b.city).slice(0, 90);
    el("iLat").value = +b.lat;
    el("iLon").value = +b.lon;
    el("iTz").value = zone;
    window.sc13LastChart = null;
    go();
    var c = window.sc13LastChart;
    if(!c) throw new Error("StarChart13 couldn't make that chart. Check the birth details and try again.");
    await wait(700); /* the wheel is drawn again once its box has its full size */
    c = window.sc13LastChart || c;
    var picture = "";
    try{ picture = el("cv").toDataURL("image/png"); }catch(e){}
    return {zone:zone, picture:picture, chart:c.pData.filter(function(p){ return p.name !== "IC"; }).map(function(p){
      var deg = Math.floor(p.degInSign);
      return {name:NAMES[p.name] || p.name, sign:p.signN, deg:deg, min:Math.min(59, Math.floor((p.degInSign - deg) * 60)), house:p.house, rx:!!p.rx};
    })};
  }

  window.addEventListener("message", function(e){
    var m = e.data;
    if(!m || m.lilith !== "make-chart" || (e.origin !== HERS && e.origin !== location.origin)) return;
    /* only her window inside this page, or the page that opened this one for her */
    var frame = document.querySelector(".sc13-lil-frame");
    if(!(frame && e.source === frame.contentWindow) && !(window.parent !== window && e.source === window.parent)) return;
    busy = busy.then(function(){ return make(m); }).then(function(got){
      got.lilith = "chart"; got.id = m.id;
      e.source.postMessage(got, e.origin);
      window.dispatchEvent(new CustomEvent("sc13-lilith-chart"));
    }).catch(function(err){ e.source.postMessage({lilith:"chart", id:m.id, error:err.message}, e.origin); });
  });
  if(window.parent !== window) window.parent.postMessage({lilith:"ready"}, "*");
})();
