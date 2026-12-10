
import type { OutilLocal } from "./outils";

export function calculer(expression: string): number {
  if (typeof expression !== "string" || expression.length > 512)
    throw new Error("Expression invalide");

  const s = expression.replace(/,/g, ".")
    .replace(/×/g, "*").replace(/÷/g, "/")
    .replace(/−/g, "-").replace(/√/g, "sqrt");

  const tokens = s.match(/\d+(?:\.\d*)?|\.\d+|sqrt|mod|[()+*/^%\-]|\s+/g) ?? [];
  if (tokens.join("") !== s) throw new Error("Caractere interdit");
  const t = tokens.filter(x => x.trim());
  let i = 0;

  function prendre(x: string): boolean {
    if (t[i] !== x) return false;
    i++;
    return true;
  }

  function primaire(): number {
    if (prendre("(")) {
      const n = somme();
      if (!prendre(")")) throw new Error("Parenthese manquante");
      return n;
    }
    if (prendre("sqrt")) {
      if (!prendre("(")) throw new Error("Parenthese requise");
      const n = somme();
      if (!prendre(")")) throw new Error("Parenthese manquante");
      return Math.sqrt(n);
    }
    const x = t[i++];
    if (!x || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(x))
      throw new Error("Nombre attendu");
    return Number(x);
  }

  function puissance(): number {
    let n = primaire();
    if (prendre("%")) n /= 100;
    if (prendre("^")) {
      const e = unaire();
      if (Math.abs(e) > 1e6) throw new Error("Exposant trop grand");
      n = Math.pow(n, e);
    }
    return n;
  }

  function unaire(): number {
    if (prendre("-")) return -unaire();
    if (prendre("+")) return unaire();
    return puissance();
  }

  function produit(): number {
    let n = unaire();
    while (true) {
      if (prendre("*")) n *= unaire();
      else if (prendre("/")) n /= unaire();
      else if (prendre("mod")) n %= unaire();
      else return n;
    }
  }

  function somme(): number {
    let n = produit();
    while (true) {
      if (prendre("+")) n += produit();
      else if (prendre("-")) n -= produit();
      else return n;
    }
  }

  const n = somme();
  if (i !== t.length || !Number.isFinite(n))
    throw new Error("Calcul invalide");
  return n;
}

const familles: Record<string, Record<string, number>> = {
  longueur: {m:1,km:1000,cm:.01,mm:.001,mi:1609.344,
    ft:.3048,in:.0254,yd:.9144},
  masse: {kg:1,g:.001,mg:.000001,t:1000,
    lb:.45359237,oz:.028349523125},
  volume: {l:1,ml:.001,cl:.01,dl:.1,m3:1000,
    gal_us:3.785411784,gal_uk:4.54609},
  duree: {s:1,min:60,h:3600,j:86400}
};

export function convertir(v: number, de: string, vers: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) ||
      Math.abs(v) > 1e15 ||
      typeof de !== "string" || typeof vers !== "string")
    throw new Error("Parametres invalides");

  const norm = (x:string): string => {
    const cle = x.trim().toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g,"")
      .replace(/°/g,"").replace(/³/g,"3")
      .replace(/\s+/g," ").trim();

    const groupes: Record<string,string[]> = {
      m:["metre","metres"],
      km:["kilometre","kilometres"],
      cm:["centimetre","centimetres"],
      mm:["millimetre","millimetres"],
      mi:["mile","miles"],
      ft:["pied","pieds","foot","feet"],
      in:["pouce","pouces","inch","inches"],
      yd:["yard","yards","verge","verges"],
      kg:["kilogramme","kilogrammes","kilo","kilos"],
      g:["gramme","grammes"],
      mg:["milligramme","milligrammes"],
      t:["tonne","tonnes"],
      lb:["livre","livres","pound","pounds"],
      oz:["once","onces","ounce","ounces"],
      l:["litre","litres","liter","liters"],
      ml:["millilitre","millilitres","milliliter","milliliters"],
      cl:["centilitre","centilitres"],
      dl:["decilitre","decilitres"],
      m3:["metre cube","metres cubes","cubic meter","cubic metre"],
      gal_us:["gallon americain","gallons americains"],
      gal_uk:["gallon britannique","gallons britanniques",
              "gallon imperial","gallons imperiaux"],
      s:["seconde","secondes","second","seconds"],
      min:["minute","minutes"],
      h:["heure","heures","hour","hours"],
      j:["jour","jours","day","days"],
      c:["celsius","centigrade","degre celsius","degres celsius"],
      f:["fahrenheit","degre fahrenheit","degres fahrenheit"],
      k:["kelvin","kelvins"]
    };

    for (const [symbole, noms] of Object.entries(groupes)) {
      if (noms.includes(cle)) return symbole;
    }
    return cle;
  };

  de = norm(de);
  vers = norm(vers);

  let resultat: number | undefined;

  if (["c","f","k"].includes(de) &&
      ["c","f","k"].includes(vers)) {
    const c = de === "c" ? v :
      de === "f" ? (v-32)*5/9 : v-273.15;

    if (c < -273.15-1e-10)
      throw new Error("Temperature sous le zero absolu");

    resultat = de === vers ? v :
      vers === "c" ? c :
      vers === "f" ? c*9/5+32 : c+273.15;
  } else {
    for (const f of Object.values(familles)) {
      if (Object.prototype.hasOwnProperty.call(f,de) &&
          Object.prototype.hasOwnProperty.call(f,vers)) {
        resultat = v*f[de]/f[vers];
        break;
      }
    }
  }

  if (resultat === undefined || !Number.isFinite(resultat) ||
      Math.abs(resultat) > 1e18)
    throw new Error("Unites incompatibles, inconnues ou hors limites");

  return resultat;
}

export const calculatriceLocale: OutilLocal = {
  nom: "calculer",
  description: "Calcul arithmetique exact selon les nombres JavaScript, pourcentages, puissances, racines.",
  signature: "- calculer : calcul mathematique\n  parametres : expression: texte",
  schema: {
    type:"object",
    properties:{expression:{type:"string"}},
    required:["expression"]
  },
  invoke: async (_,input) => {
    try {
      const p = JSON.parse(input);
      return {ok:true,resultat:calculer(p.expression)};
    } catch {
      return {ok:false,code:"CALCUL_INVALIDE"};
    }
  }
};

export const conversionLocale: OutilLocal = {
  nom:"conversion",
  description:"Convertir des unites de longueur, masse, volume, duree et temperature. Gallons gal_us ou gal_uk.",
  signature:"- conversion : convertir des unites\n  parametres : valeur: nombre, de: texte, vers: texte",
  schema:{
    type:"object",
    properties:{
      valeur:{type:"number"},
      de:{type:"string"},
      vers:{type:"string"}
    },
    required:["valeur","de","vers"]
  },
  invoke:async (_,input) => {
    try {
      const p = JSON.parse(input);
      return {ok:true,resultat:convertir(p.valeur,p.de,p.vers)};
    } catch {
      return {ok:false,code:"CONVERSION_INVALIDE"};
    }
  }
};
