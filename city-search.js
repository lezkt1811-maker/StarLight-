/* City search from this site's own list, so no outside service can break it.
   The list is split into small files by the first two letters: /cities/ka.json holds Kansas City, Karachi...
   One row: [name, state or region, country, latitude, longitude, time zone], biggest places first.
   Lilith's page uses this same file. */
(function(){
  "use strict";
  var HOME = /(^|\.)starchart13\.com$/.test(location.hostname) ? "" : "https://starchart13.com";
  var STATES = {al:"alabama",ak:"alaska",az:"arizona",ar:"arkansas",ca:"california",co:"colorado",ct:"connecticut",de:"delaware",fl:"florida",ga:"georgia",hi:"hawaii",id:"idaho",il:"illinois",in:"indiana",ia:"iowa",ks:"kansas",ky:"kentucky",la:"louisiana",me:"maine",md:"maryland",ma:"massachusetts",mi:"michigan",mn:"minnesota",ms:"mississippi",mo:"missouri",mt:"montana",ne:"nebraska",nv:"nevada",nh:"new hampshire",nj:"new jersey",nm:"new mexico",ny:"new york",nc:"north carolina",nd:"north dakota",oh:"ohio",ok:"oklahoma",or:"oregon",pa:"pennsylvania",ri:"rhode island",sc:"south carolina",sd:"south dakota",tn:"tennessee",tx:"texas",ut:"utah",vt:"vermont",va:"virginia",wa:"washington",wv:"west virginia",wi:"wisconsin",wy:"wyoming",dc:"district of columbia",usa:"united states",us:"united states",uk:"united kingdom"};
  /* newer time zone names that an older phone may not know yet, with the zone they came from */
  var OLDER = {"Europe/Kyiv":"Europe/Kiev", "America/Ciudad_Juarez":"America/Ojinaga", "Asia/Qostanay":"Asia/Almaty", "America/Nuuk":"America/Godthab", "Pacific/Kanton":"Pacific/Enderbury", "America/Coyhaique":"America/Punta_Arenas"};
  function zoneFor(z){
    for(var i = 0; i < 3 && z; i++){ try{ new Intl.DateTimeFormat("en-US", {timeZone:z}); return z; }catch(e){ z = OLDER[z]; } }
    return ""; /* the form looks it up instead */
  }
  var files = {};
  /* "St. Louis", "saint louis" and "St Louis" are the same; so are "München" and "munchen" */
  function plain(t){
    return String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/ł/g, "l").replace(/æ/g, "ae")
      .replace(/['’.`]/g, "").replace(/[-,\/()]+/g, " ").replace(/\bsaint\b/g, "st").replace(/\s+/g, " ").trim();
  }
  function file(key){
    return files[key] || (files[key] = fetch(HOME + "/cities/" + key + ".json").then(function(r){
      if(r.status === 404) return [];
      if(!r.ok) throw new Error("list " + r.status);
      return r.json();
    }).then(function(rows){ return rows.map(function(r){ return {row:r, town:plain(r[0]), where:[plain(r[1]), plain(r[2])]}; }); })
      .catch(function(e){ delete files[key]; throw e; }));
  }
  function match(rows, town, where){
    where = STATES[where] || where;
    var hits = rows.filter(function(c){
      return c.town.indexOf(town) === 0 && (!where || c.where.some(function(w){ return w.indexOf(where) === 0; }) || (c.where[0] + " " + c.where[1]).indexOf(where) === 0);
    });
    /* the exact name first, then names that only begin that way; each group is already biggest first */
    return hits.filter(function(c){ return c.town === town; }).concat(hits.filter(function(c){ return c.town !== town; }));
  }
  /* Up to 8 places: [{name, lat, lon, zone, exact}] (exact: the whole town name was typed) */
  async function find(text){
    var cut = String(text).indexOf(","), town = plain(cut < 0 ? text : String(text).slice(0, cut)), where = cut < 0 ? "" : plain(String(text).slice(cut + 1));
    if(town === "nyc") town = "new york";
    var key = town.replace(/[^a-z0-9]/g, "").slice(0, 2);
    if(key.length < 2) return [];
    var rows = await file(key), hits = match(rows, town, where), words = town.split(" ");
    /* no comma: "kansas city mo", "portland oregon" */
    for(var i = words.length - 1; !hits.length && !where && i > 0; i--) hits = match(rows, words.slice(0, i).join(" "), words.slice(i).join(" "));
    var seen = {}, spot = {};
    return hits.map(function(c){
      var r = c.row, us = r[2] === "United States";
      return {name:[r[0], r[1], us ? "" : r[2]].filter(function(x, n, all){ return x && all.indexOf(x) === n || n === 1 && x; }).join(", "), lat:r[3], lon:r[4], zone:zoneFor(r[5]), exact:c.town === town || words.length > 1 && !where && town.indexOf(c.town + " ") === 0};
    }).filter(function(c){ var at = c.lat + "," + c.lon; return !seen[c.name] && !spot[at] && (seen[c.name] = spot[at] = true); }).slice(0, 8);
  }
  globalThis.sc13Cities = {find:find, plain:plain};
})();
