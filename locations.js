"use strict";
/* ---------- locations and zones (aspects and drying speeds are assumptions) ----------
   pt = index into the location's points; half = hours for half the water to drain; ke = how much evaporation reaches the soil.
   Turin Hills is the default. The other areas use rougher guesses: soil type and exposure only. */
const LOCATIONS = [
  {id:"turin", group:"Hills", name:"Turin Hills", sub:"Superga, Rivodora, Cordova, Pino, Maddalena, Moncalieri",
    points:[{lat:45.081,lon:7.767,elev:550},{lat:45.036,lon:7.722,elev:450},{lat:45.089,lon:7.800,elev:350}],
    zones:[
      {id:"north", name:"Superga north side", trails:"San Mauro, trail 29, Bob", pt:0, half:110, ke:0.4, note:"north-facing, shaded", anchor:{lat:45.087,lon:7.772}},
      {id:"sassi", name:"Superga from Sassi", trails:"trails 26, 28, 600", pt:0, half:85, ke:0.6, note:"west-facing woods", anchor:{lat:45.076,lon:7.752}},
      {id:"rivodora", name:"Rivodora valley", trails:"Anello di Rivodora, trail 58", pt:2, half:115, ke:0.4, note:"deep wooded valley, damp floor", anchor:{lat:45.0875,lon:7.7872}},
      {id:"cordova", name:"Cordova", trails:"around Strada Cordova, Baldissero side", pt:2, half:90, ke:0.6, note:"north-east slopes, woods and fields", anchor:{lat:45.0894,lon:7.8134}},
      {id:"ridge", name:"Pino and Eremo ridge", trails:"trails 31, 32", pt:1, half:60, ke:0.8, note:"ridge line, drains well", anchor:{lat:45.05,lon:7.76}},
      {id:"madd", name:"Maddalena towards Turin", trails:"trails 10, 12, 14, 16", pt:1, half:90, ke:0.6, note:"north-west woods", anchor:{lat:45.045,lon:7.712}},
      {id:"south", name:"Moncalieri and Pecetto side", trails:"south slopes", pt:1, half:55, ke:1.0, note:"south-facing, sunny", anchor:{lat:45.028,lon:7.738}}
    ]},
  {id:"langhe", group:"Hills", name:"Langhe and Roero", sub:"Alba, La Morra, Canale",
    points:[{lat:44.800,lon:7.990,elev:300},{lat:44.630,lon:7.950,elev:450}],
    zones:[
      {id:"roero-rocche", name:"Roero rocche", trails:"sandy gullies around Canale and Montà", pt:0, half:40, ke:1.0, note:"sandy soil, drains fast"},
      {id:"langhe-vineyard-tracks", name:"Langhe vineyard tracks", trails:"ridges around La Morra and Barolo", pt:1, half:90, ke:0.9, note:"clay-marl, sticky when wet"},
      {id:"langhe-woods", name:"Langhe woods", trails:"hazel and oak woods on north slopes", pt:1, half:120, ke:0.4, note:"north-facing clay, shaded"}
    ]},
  {id:"monferrato", group:"Hills", name:"Monferrato", sub:"Asti and Casale hills",
    points:[{lat:45.030,lon:8.300,elev:250}],
    zones:[
      {id:"vineyard-ridges", name:"Vineyard ridges", trails:"farm roads on the ridge tops", pt:0, half:70, ke:1.0, note:"open clay, sun and wind"},
      {id:"wooded-valleys", name:"Wooded valleys", trails:"singletrack in the side valleys", pt:0, half:120, ke:0.4, note:"shaded clay, slow to dry"}
    ]},
  {id:"ivrea", group:"Hills", name:"Serra d'Ivrea", sub:"Ivrea, Canavese lakes",
    points:[{lat:45.500,lon:7.960,elev:550},{lat:45.480,lon:7.890,elev:300}],
    zones:[
      {id:"serra-ridge", name:"Serra ridge", trails:"moraine crest", pt:0, half:40, ke:0.8, note:"glacial gravel, drains well"},
      {id:"five-lakes-woods", name:"Five lakes woods", trails:"around the lakes of Ivrea", pt:1, half:70, ke:0.5, note:"rocky woods, damp hollows"}
    ]},
  {id:"susa", group:"Prealps", name:"Lower Val di Susa", sub:"Musinè, Avigliana",
    points:[{lat:45.120,lon:7.450,elev:600},{lat:45.075,lon:7.390,elev:400}],
    zones:[
      {id:"musin-south-face", name:"Musinè south face", trails:"rocky trails above Caselette", pt:0, half:35, ke:1.0, note:"south-facing rock, dries fast"},
      {id:"avigliana-lakes-and-woods", name:"Avigliana lakes and woods", trails:"Monte Pirchiriano side", pt:1, half:80, ke:0.5, note:"mixed woods, some clay"}
    ]},
  {id:"biella", group:"Prealps", name:"Oasi Zegna", sub:"Bielmonte, Trivero",
    points:[{lat:45.665,lon:8.090,elev:1500},{lat:45.660,lon:8.170,elev:800}],
    zones:[
      {id:"bielmonte-high-trails", name:"Bielmonte high trails", trails:"above the Panoramica Zegna", pt:0, half:60, ke:0.7, note:"open slopes, snow in winter"},
      {id:"trivero-woods", name:"Trivero woods", trails:"beech woods down to the valley", pt:1, half:90, ke:0.4, note:"shaded, leaf litter"}
    ]},
  {id:"mottarone", group:"Prealps", name:"Mottarone and Lake Orta", sub:"Stresa, Orta San Giulio",
    points:[{lat:45.880,lon:8.455,elev:1400},{lat:45.800,lon:8.400,elev:400}],
    zones:[
      {id:"mottarone-summit-trails", name:"Mottarone summit trails", trails:"towards Stresa and Armeno", pt:0, half:60, ke:0.7, note:"open meadows, snow in winter"},
      {id:"lake-orta-woods", name:"Lake Orta woods", trails:"chestnut woods above Orta", pt:1, half:80, ke:0.5, note:"granite sand under leaves"}
    ]},
  {id:"vialattea", group:"Alps", name:"Via Lattea", sub:"Sauze d'Oulx, Sestriere, Bardonecchia",
    points:[{lat:45.027,lon:6.859,elev:1500},{lat:44.958,lon:6.879,elev:2035},{lat:45.078,lon:6.704,elev:1312}],
    zones:[
      {id:"sauze-d-oulx-forest", name:"Sauze d'Oulx forest", trails:"bike park and larch woods", pt:0, half:50, ke:0.6, note:"larch forest, stony"},
      {id:"sestriere-high-trails", name:"Sestriere high trails", trails:"above the tree line", pt:1, half:45, ke:0.9, note:"alpine, snow Nov to May"},
      {id:"bardonecchia", name:"Bardonecchia", trails:"bike park and valley trails", pt:2, half:55, ke:0.6, note:"mixed woods"}
    ]},
  {id:"limone", group:"Alps", name:"Limone Piemonte", sub:"Valle Vermenagna, Cuneo",
    points:[{lat:44.200,lon:7.575,elev:1100}],
    zones:[
      {id:"limone-bike-park", name:"Limone bike park", trails:"lift-served trails", pt:0, half:55, ke:0.6, note:"open slopes, snow in winter"},
      {id:"vermenagna-woods", name:"Vermenagna woods", trails:"valley singletrack", pt:0, half:80, ke:0.4, note:"shaded woods"}
    ]},
  {id:"ossola", group:"Alps", name:"Domobianca and Ossola", sub:"Domodossola",
    points:[{lat:46.105,lon:8.275,elev:1100}],
    zones:[
      {id:"domobianca-bike-park", name:"Domobianca bike park", trails:"lift-served trails above Domodossola", pt:0, half:50, ke:0.6, note:"stony forest, snow in winter"},
      {id:"ossola-valley-woods", name:"Ossola valley woods", trails:"chestnut woods on the valley side", pt:0, half:75, ke:0.5, note:"granite sand"}
    ]}
];
const DEFAULT_LOC = "turin";
if (typeof module !== "undefined") module.exports = {LOCATIONS, DEFAULT_LOC};
