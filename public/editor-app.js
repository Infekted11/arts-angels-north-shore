// public/editor-crypto.js
var encoder = new TextEncoder();
var decoder = new TextDecoder();
var toBase64 = (bytes) => {
  if (bytes.toBase64) return bytes.toBase64();
  let value = "";
  for (let i = 0; i < bytes.length; i += 32768) value += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(value);
};
var fromBase64 = (value) => {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value);
  const binary = atob(value), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};
async function encrypt(value, key, context4) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(context4) }, key, encoder.encode(JSON.stringify(value)));
  return { version: 1, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}
async function decrypt(envelope, key, context4) {
  if (envelope.version !== 1) throw new Error("Unsupported encrypted file.");
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(envelope.iv), additionalData: encoder.encode(context4) }, key, fromBase64(envelope.data));
  return JSON.parse(decoder.decode(data));
}

// public/cards-model.js
function validateCards(value, draft2 = false) {
  if (value?.version !== 1 || !Array.isArray(value.cards) || value.cards.length > 5)
    throw new Error("You can have up to five homepage cards.");
  for (const card of [...value.cards, value.fallback]) {
    if (typeof card?.title !== "string" || card.title.length > 120 || typeof card.blurb !== "string" || card.blurb.length > 800 || typeof card.photo !== "string" || !draft2 && (!card.title.trim() || !card.blurb.trim()) || !(/^\/(?:assets\/b7f88a4da27add239b02\.jpeg|uploads\/cards\/[a-f0-9-]{36}\.jpg)$/.test(card.photo) || draft2 && (!card.photo || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(card.photo))))
      throw new Error("Each card needs a title, blurb and photo. Check the default card too.");
  }
  return value;
}

// editor/original-welcome.json
var original_welcome_default = {
  version: 1,
  cards: [],
  fallback: {
    title: "Welcome",
    blurb: "The Arts Angels at North Shore is a district-wide nonprofit organization dedicated to supporting, celebrating, and strengthening Fine & Performing Arts throughout the North Shore School District. We envision a school community in which every student has the opportunity to discover, develop, and share their creative talents, where families and educators work together to strengthen arts education, and where the Fine and Performing Arts are recognized as an essential part of every child\u2019s education.",
    photo: "/assets/b7f88a4da27add239b02.jpeg"
  }
};

// editor/gallery-limits.js
var GALLERY_PHOTO_BYTES = 20 * 1024 * 1024;
var GALLERY_BATCH_BYTES = 200 * 1024 * 1024;
var GALLERY_BATCH_COUNT = 50;
var GALLERY_PART_BYTES = 3 * 1024 * 1024;
var GALLERY_MEDIA_PATH = /^gallery\/media\/[a-f0-9-]{36}\/[0-9]{1,2}\.json$/;

// editor/gallery-image.js
var GALLERY_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,.heic,.heif";
var standardTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];
var isHeic = (file) => /^image\/hei[cf](?:-sequence)?$/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
async function prepareGalleryImage(file, onConvert = () => {
}) {
  if (file.size < 1 || file.size > GALLERY_PHOTO_BYTES || !isHeic(file) && !standardTypes.includes(file.type)) {
    throw new Error("Choose PNG, JPEG, GIF, WebP, HEIC or HEIF photos of 20 MB or smaller each.");
  }
  if (isHeic(file)) {
    onConvert(file.name);
    try {
      const decoderURL = new URL("./editor-heic.js", import.meta.url).href;
      const { heicTo } = await import(decoderURL);
      const jpeg = await heicTo({ blob: file, type: "image/jpeg", quality: 0.9 });
      file = new File([jpeg], file.name.replace(/\.(heic|heif)$/i, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
    } catch {
      throw new Error(`${file.name} could not be converted. Try exporting it as a JPEG and uploading again.`);
    }
    if (file.size > GALLERY_PHOTO_BYTES) throw new Error(`${file.name} is larger than 20 MB after conversion. Choose a smaller photo.`);
  }
  const preview = URL.createObjectURL(file), image = new Image();
  try {
    image.src = preview;
    await image.decode();
  } catch {
    throw new Error(`${file.name} could not be opened as an image.`);
  } finally {
    URL.revokeObjectURL(preview);
  }
  return file;
}

// editor/cards.js
var live = "public/cards.json";
var draft = "cards/draft.json";
var context = "aans:cards:v1";
async function resize(file) {
  const bitmap = await createImageBitmap(await prepareGalleryImage(file));
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.86);
}
function mountCardsEditor({ backend, base, task, message }) {
  const section = document.createElement("section");
  section.id = "cards-workspace";
  section.hidden = true;
  document.querySelector("main").append(section);
  let value, expected, dirty = false;
  const previews = /* @__PURE__ */ new Map();
  async function save(publish = false) {
    const next = structuredClone(validateCards(value, true));
    const changes = [];
    if (publish) {
      for (const card of [...next.cards, next.fallback]) {
        if (!card.photo.startsWith("data:")) continue;
        const path = "public/uploads/cards/" + crypto.randomUUID() + ".jpg";
        changes.push(await backend.stagePostBlob(path, card.photo.split(",")[1]));
        previews.set("/" + path.slice(7), card.photo);
        card.photo = "/" + path.slice(7);
      }
      changes.push({ path: live, content: toBase64(new TextEncoder().encode(JSON.stringify(validateCards(next)))) });
    }
    changes.push(await backend.stagePostBlob(draft, JSON.stringify(await encrypt(next, backend.key, context))));
    const result = await backend.commit(publish ? "Publish cards" : "Save encrypted cards draft", changes, { ...expected });
    for (const [path, sha] of result.files) if (path in expected) expected[path] = sha;
    value.cards.forEach((card, i) => card.photo = next.cards[i].photo);
    value.fallback.photo = next.fallback.photo;
    dirty = false;
    message(publish ? "Cards published." : "Cards draft saved.");
  }
  function render() {
    section.innerHTML = `<div class="library-heading"><h1>Cards</h1><span>${value.cards.length} of 5</span></div>
      <p>Cards appear in this order and rotate every five seconds. Publish to update the homepage.</p>
      <div class="card-fields"></div>
      <button type="button" id="add-card">+ New card</button>
      <details><summary>Default card</summary><p>Shown only when there are no cards. The Welcome banner stays above this photo and blurb.</p></details>
      <div class="cards-actions"><button id="save-cards">Save draft</button><button id="publish-cards">Publish cards</button></div>`;
    const add = section.querySelector("#add-card");
    add.hidden = value.cards.length >= 5;
    add.onclick = () => {
      value.cards.push({ title: "", blurb: "", photo: "" });
      dirty = true;
      render();
      section.querySelector(".card-fields fieldset:last-child input").focus();
    };
    section.querySelector("#save-cards").onclick = () => task(() => save());
    section.querySelector("#publish-cards").onclick = () => task(() => save(true));
    function fields(card, index) {
      const fallback = index === void 0;
      const box = document.createElement("fieldset");
      box.innerHTML = `<legend>${fallback ? "Default" : "Card " + (index + 1)}</legend>
        <label>Title<input maxlength="120"></label>
        <label>Blurb<textarea maxlength="800" rows="4"></textarea></label>
        <img alt="Photo preview"><label>Photo<input type="file" accept="${GALLERY_ACCEPT}"></label>
        <button type="button">${fallback ? "Restore Welcome" : "Delete card"}</button>`;
      for (const [key, input] of [["title", box.querySelector("input")], ["blurb", box.querySelector("textarea")]]) {
        input.value = card[key];
        input.oninput = () => {
          card[key] = input.value;
          dirty = true;
        };
      }
      const img = box.querySelector("img");
      img.hidden = !card.photo;
      if (card.photo) img.src = previews.get(card.photo) || (card.photo.startsWith("/") ? new URL(card.photo.slice(1), base) : card.photo);
      const picker = box.querySelector("[type=file]");
      picker.onchange = () => task(async () => {
        if (!picker.files.length) return;
        const file = picker.files[0];
        picker.value = "";
        card.photo = await resize(file);
        dirty = true;
        img.src = card.photo;
        img.hidden = false;
      });
      box.querySelector("button").onclick = () => {
        if (!confirm(fallback ? "Restore the original Welcome card?" : "Delete this card from the draft?")) return;
        if (fallback) value.fallback = structuredClone(original_welcome_default.fallback);
        else value.cards.splice(index, 1);
        dirty = true;
        render();
      };
      section.querySelector(fallback ? "details" : ".card-fields").append(box);
    }
    value.cards.forEach(fields);
    fields(value.fallback);
    section.querySelector("details").open = !value.cards.length;
  }
  return {
    async show() {
      if (!value) {
        const { files } = await backend.snapshot();
        expected = { [live]: files.get(live) || null, [draft]: files.get(draft) || null };
        value = expected[draft] ? validateCards(await decrypt(await backend.readBlob(expected[draft]), backend.key, context), true) : expected[live] ? validateCards(await backend.readBlob(expected[live])) : structuredClone(original_welcome_default);
        render();
      }
      section.hidden = false;
    },
    hide() {
      section.hidden = true;
    },
    async saveIfDirty() {
      if (dirty) await save();
    }
  };
}

// node_modules/dompurify/dist/purify.es.mjs
function _OverloadYield(e, d) {
  this.v = e, this.k = d;
}
function _arrayLikeToArray(r, a) {
  (null == a || a > r.length) && (a = r.length);
  for (var e = 0, n = Array(a); e < a; e++) n[e] = r[e];
  return n;
}
function _iterableToArrayLimit(r, t) {
  var e = null == r ? null : "undefined" != typeof Symbol && r[Symbol.iterator] || r["@@iterator"];
  if (Array.isArray(r) && (null == e || e === ("undefined" != typeof Symbol && [][Symbol.iterator]) || e === []["@@iterator"])) return r;
  if (null != e) {
    var l, n, i, a, u = [], o = true, f = false;
    try {
      if (i = (e = e.call(r)).next, 0 === t) {
        if (Object(e) !== e) return;
        o = false;
      } else for (; !(o = (l = i.call(e)).done) && (u.push(l.value), u.length !== t); o = true) ;
    } catch (r2) {
      f = true, n = r2;
    } finally {
      try {
        if (!o && null != e.return && (a = e.return(), Object(a) !== a)) return;
      } finally {
        if (f) throw n;
      }
    }
    return u;
  }
}
function _nonIterableRest() {
  throw new TypeError("Invalid attempt to destructure non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.");
}
function _slicedToArray(r, e) {
  return _iterableToArrayLimit(r, e) || _unsupportedIterableToArray(r, e) || _nonIterableRest();
}
function _unsupportedIterableToArray(r, a) {
  if (r) {
    if ("string" == typeof r) return _arrayLikeToArray(r, a);
    var t = {}.toString.call(r).slice(8, -1);
    return "Object" === t && r.constructor && (t = r.constructor.name), "Map" === t || "Set" === t ? Array.from(r) : "Arguments" === t || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(t) ? _arrayLikeToArray(r, a) : void 0;
  }
}
function AsyncGenerator(e) {
  var t, n;
  function resume(t2, n2) {
    try {
      var r = e[t2](n2), o = r.value, u = o instanceof _OverloadYield;
      Promise.resolve(u ? o.v : o).then(function(n3) {
        if (u) {
          var i = "return" === t2 && o.k ? t2 : "next";
          if (!o.k || n3.done) return resume(i, n3);
          n3 = e[i](n3).value;
        }
        settle(!!r.done, n3);
      }, function(e2) {
        resume("throw", e2);
      });
    } catch (e2) {
      settle(2, e2);
    }
  }
  function settle(e2, r) {
    2 === e2 ? t.reject(r) : t.resolve({
      value: r,
      done: e2
    }), (t = t.next) ? resume(t.key, t.arg) : n = null;
  }
  this._invoke = function(e2, r) {
    return new Promise(function(o, u) {
      var i = {
        key: e2,
        arg: r,
        resolve: o,
        reject: u,
        next: null
      };
      n ? n = n.next = i : (t = n = i, resume(e2, r));
    });
  }, "function" != typeof e.return && (this.return = void 0);
}
AsyncGenerator.prototype["function" == typeof Symbol && Symbol.asyncIterator || "@@asyncIterator"] = function() {
  return this;
}, AsyncGenerator.prototype.next = function(e) {
  return this._invoke("next", e);
}, AsyncGenerator.prototype.throw = function(e) {
  return this._invoke("throw", e);
}, AsyncGenerator.prototype.return = function(e) {
  return this._invoke("return", e);
};
var entries = Object.entries;
var objectKeys = Object.keys;
var setPrototypeOf = Object.setPrototypeOf;
var isFrozen = Object.isFrozen;
var getPrototypeOf = Object.getPrototypeOf;
var getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
var freeze = Object.freeze;
var seal = Object.seal;
var create = Object.create;
var _ref = typeof Reflect !== "undefined" && Reflect;
var apply = _ref.apply;
var construct = _ref.construct;
if (!freeze) freeze = function freeze2(x) {
  return x;
};
if (!seal) seal = function seal2(x) {
  return x;
};
if (!apply) apply = function apply2(func, thisArg) {
  for (var _len = arguments.length, args = new Array(_len > 2 ? _len - 2 : 0), _key = 2; _key < _len; _key++) args[_key - 2] = arguments[_key];
  return func.apply(thisArg, args);
};
if (!construct) construct = function construct2(Func) {
  for (var _len2 = arguments.length, args = new Array(_len2 > 1 ? _len2 - 1 : 0), _key2 = 1; _key2 < _len2; _key2++) args[_key2 - 1] = arguments[_key2];
  return new Func(...args);
};
var arrayForEach = unapply(Array.prototype.forEach);
var arrayLastIndexOf = unapply(Array.prototype.lastIndexOf);
var arrayPop = unapply(Array.prototype.pop);
var arrayPush = unapply(Array.prototype.push);
var arraySlice = unapply(Array.prototype.slice);
var arraySplice = unapply(Array.prototype.splice);
var arrayIsArray = Array.isArray;
var setCreate = unconstruct(Set);
var setAdd = unapply(Set.prototype.add);
var setHas = unapply(Set.prototype.has);
var setDelete = unapply(Set.prototype.delete);
var mapCreate = unconstruct(Map);
var mapGet = unapply(Map.prototype.get);
var mapSet = unapply(Map.prototype.set);
var stringToLowerCase = unapply(String.prototype.toLowerCase);
var stringToString = unapply(String.prototype.toString);
var stringMatch = unapply(String.prototype.match);
var stringReplace = unapply(String.prototype.replace);
var stringIndexOf = unapply(String.prototype.indexOf);
var stringTrim = unapply(String.prototype.trim);
var numberToString = unapply(Number.prototype.toString);
var booleanToString = unapply(Boolean.prototype.toString);
var bigintToString = typeof BigInt === "undefined" ? null : unapply(BigInt.prototype.toString);
var symbolToString = typeof Symbol === "undefined" ? null : unapply(Symbol.prototype.toString);
var objectHasOwnProperty = unapply(Object.prototype.hasOwnProperty);
var objectToString = unapply(Object.prototype.toString);
var regExpTestRaw = RegExp.prototype.test;
var regExpTest = function regExpTest2(regExp, value) {
  if (regExp instanceof RegExp) regExp.lastIndex = 0;
  return apply(regExpTestRaw, regExp, [value]);
};
var typeErrorCreate = unconstruct(TypeError);
function unapply(func) {
  return function(thisArg) {
    for (var _len3 = arguments.length, args = new Array(_len3 > 1 ? _len3 - 1 : 0), _key3 = 1; _key3 < _len3; _key3++) args[_key3 - 1] = arguments[_key3];
    return apply(func, thisArg, args);
  };
}
function unconstruct(Func) {
  return function() {
    for (var _len4 = arguments.length, args = new Array(_len4), _key4 = 0; _key4 < _len4; _key4++) args[_key4] = arguments[_key4];
    return construct(Func, args);
  };
}
function addToSet(set, array) {
  let transformCaseFunc = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : stringToLowerCase;
  if (setPrototypeOf) setPrototypeOf(set, null);
  if (!arrayIsArray(array)) return set;
  let l = array.length;
  while (l--) {
    let element = array[l];
    if (typeof element === "string") {
      const lcElement = transformCaseFunc(element);
      if (lcElement !== element) {
        if (!isFrozen(array)) array[l] = lcElement;
        element = lcElement;
      }
    }
    set[element] = true;
  }
  return set;
}
function cleanArray(array) {
  for (let index = 0; index < array.length; index++) if (!objectHasOwnProperty(array, index)) array[index] = null;
  return array;
}
function clone(object) {
  const newObject = create(null);
  for (const _ref2 of entries(object)) {
    var _ref3 = _slicedToArray(_ref2, 2);
    const property = _ref3[0];
    const value = _ref3[1];
    if (objectHasOwnProperty(object, property)) {
      if (arrayIsArray(value)) newObject[property] = cleanArray(value);
      else if (value && typeof value === "object" && value.constructor === Object) newObject[property] = clone(value);
      else newObject[property] = value;
    }
  }
  return newObject;
}
function cloneSet(set) {
  const newSet = create(null);
  const keys = objectKeys(set);
  let l = keys.length;
  while (l--) newSet[keys[l]] = set[keys[l]];
  return newSet;
}
function stringifyValue(value) {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
      return numberToString(value);
    case "boolean":
      return booleanToString(value);
    case "bigint":
      return bigintToString ? bigintToString(value) : "0";
    case "symbol":
      return symbolToString ? symbolToString(value) : "Symbol()";
    case "undefined":
      return objectToString(value);
    case "function":
    case "object": {
      if (value === null) return objectToString(value);
      const valueAsRecord = value;
      const valueToString = lookupGetter(valueAsRecord, "toString");
      if (typeof valueToString === "function") {
        const stringified = valueToString(valueAsRecord);
        return typeof stringified === "string" ? stringified : objectToString(stringified);
      }
      return objectToString(value);
    }
    default:
      return objectToString(value);
  }
}
function lookupGetter(object, prop) {
  while (object !== null) {
    const desc = getOwnPropertyDescriptor(object, prop);
    if (desc) {
      if (desc.get) return unapply(desc.get);
      if (typeof desc.value === "function") return unapply(desc.value);
    }
    object = getPrototypeOf(object);
  }
  function fallbackValue() {
    return null;
  }
  return fallbackValue;
}
function lookupAccessor(object, prop) {
  while (object !== null) {
    const desc = getOwnPropertyDescriptor(object, prop);
    if (desc) return desc.get ? unapply(desc.get) : null;
    object = getPrototypeOf(object);
  }
  return null;
}
function isRegex(value) {
  if (!value) return false;
  try {
    regExpTest(value, "");
    return true;
  } catch (_unused) {
    return false;
  }
}
var html$1 = freeze([
  "a",
  "abbr",
  "acronym",
  "address",
  "area",
  "article",
  "aside",
  "audio",
  "b",
  "bdi",
  "bdo",
  "big",
  "blink",
  "blockquote",
  "body",
  "br",
  "button",
  "canvas",
  "caption",
  "center",
  "cite",
  "code",
  "col",
  "colgroup",
  "content",
  "data",
  "datalist",
  "dd",
  "decorator",
  "del",
  "details",
  "dfn",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "element",
  "em",
  "fieldset",
  "figcaption",
  "figure",
  "font",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hgroup",
  "hr",
  "html",
  "i",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "legend",
  "li",
  "main",
  "map",
  "mark",
  "marquee",
  "menu",
  "menuitem",
  "meter",
  "nav",
  "nobr",
  "ol",
  "optgroup",
  "option",
  "output",
  "p",
  "picture",
  "pre",
  "progress",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "search",
  "section",
  "select",
  "shadow",
  "slot",
  "small",
  "source",
  "spacer",
  "span",
  "strike",
  "strong",
  "style",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "template",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "track",
  "tt",
  "u",
  "ul",
  "var",
  "video",
  "wbr"
]);
var svg$1 = freeze([
  "svg",
  "a",
  "altglyph",
  "altglyphdef",
  "altglyphitem",
  "animatecolor",
  "animatemotion",
  "animatetransform",
  "circle",
  "clippath",
  "defs",
  "desc",
  "ellipse",
  "filter",
  "font",
  "g",
  "glyph",
  "glyphref",
  "hkern",
  "image",
  "line",
  "lineargradient",
  "marker",
  "mask",
  "metadata",
  "mpath",
  "path",
  "pattern",
  "polygon",
  "polyline",
  "radialgradient",
  "rect",
  "stop",
  "style",
  "switch",
  "symbol",
  "text",
  "textpath",
  "title",
  "tref",
  "tspan",
  "view",
  "vkern"
]);
var svgFilters = freeze([
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feDropShadow",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feImage",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence"
]);
var svgDisallowed = freeze([
  "animate",
  "color-profile",
  "cursor",
  "discard",
  "font-face",
  "font-face-format",
  "font-face-name",
  "font-face-src",
  "font-face-uri",
  "foreignobject",
  "hatch",
  "hatchpath",
  "mesh",
  "meshgradient",
  "meshpatch",
  "meshrow",
  "missing-glyph",
  "script",
  "set",
  "solidcolor",
  "unknown",
  "use"
]);
var mathMl$1 = freeze([
  "math",
  "menclose",
  "merror",
  "mfenced",
  "mfrac",
  "mglyph",
  "mi",
  "mlabeledtr",
  "mmultiscripts",
  "mn",
  "mo",
  "mover",
  "mpadded",
  "mphantom",
  "mroot",
  "mrow",
  "ms",
  "mspace",
  "msqrt",
  "mstyle",
  "msub",
  "msup",
  "msubsup",
  "mtable",
  "mtd",
  "mtext",
  "mtr",
  "munder",
  "munderover",
  "mprescripts"
]);
var mathMlDisallowed = freeze([
  "maction",
  "maligngroup",
  "malignmark",
  "mlongdiv",
  "mscarries",
  "mscarry",
  "msgroup",
  "mstack",
  "msline",
  "msrow",
  "semantics",
  "annotation",
  "annotation-xml",
  "mprescripts",
  "none"
]);
var text = freeze(["#text"]);
var html = freeze([
  "accept",
  "action",
  "align",
  "alt",
  "autocapitalize",
  "autocomplete",
  "autopictureinpicture",
  "autoplay",
  "background",
  "bgcolor",
  "border",
  "capture",
  "cellpadding",
  "cellspacing",
  "checked",
  "cite",
  "class",
  "clear",
  "color",
  "cols",
  "colspan",
  "command",
  "commandfor",
  "controls",
  "controlslist",
  "coords",
  "crossorigin",
  "datetime",
  "decoding",
  "default",
  "dir",
  "disabled",
  "disablepictureinpicture",
  "disableremoteplayback",
  "download",
  "draggable",
  "enctype",
  "enterkeyhint",
  "exportparts",
  "face",
  "for",
  "headers",
  "height",
  "hidden",
  "high",
  "href",
  "hreflang",
  "id",
  "inert",
  "inputmode",
  "integrity",
  "ismap",
  "kind",
  "label",
  "lang",
  "list",
  "loading",
  "loop",
  "low",
  "max",
  "maxlength",
  "media",
  "method",
  "min",
  "minlength",
  "multiple",
  "muted",
  "name",
  "nonce",
  "noshade",
  "novalidate",
  "nowrap",
  "open",
  "optimum",
  "part",
  "pattern",
  "placeholder",
  "playsinline",
  "popover",
  "popovertarget",
  "popovertargetaction",
  "poster",
  "preload",
  "pubdate",
  "radiogroup",
  "readonly",
  "rel",
  "required",
  "rev",
  "reversed",
  "role",
  "rows",
  "rowspan",
  "spellcheck",
  "scope",
  "selected",
  "shape",
  "size",
  "sizes",
  "slot",
  "span",
  "srclang",
  "start",
  "src",
  "srcset",
  "step",
  "style",
  "summary",
  "tabindex",
  "title",
  "translate",
  "type",
  "usemap",
  "valign",
  "value",
  "width",
  "wrap",
  "xmlns"
]);
var svg = freeze([
  "accent-height",
  "accumulate",
  "additive",
  "alignment-baseline",
  "amplitude",
  "ascent",
  "attributename",
  "attributetype",
  "azimuth",
  "basefrequency",
  "baseline-shift",
  "begin",
  "bias",
  "by",
  "class",
  "clip",
  "clippathunits",
  "clip-path",
  "clip-rule",
  "color",
  "color-interpolation",
  "color-interpolation-filters",
  "color-profile",
  "color-rendering",
  "cx",
  "cy",
  "d",
  "dx",
  "dy",
  "diffuseconstant",
  "direction",
  "display",
  "divisor",
  "dominant-baseline",
  "dur",
  "edgemode",
  "elevation",
  "end",
  "exponent",
  "fill",
  "fill-opacity",
  "fill-rule",
  "filter",
  "filterunits",
  "flood-color",
  "flood-opacity",
  "font-family",
  "font-size",
  "font-size-adjust",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-weight",
  "fx",
  "fy",
  "g1",
  "g2",
  "glyph-name",
  "glyphref",
  "gradientunits",
  "gradienttransform",
  "height",
  "href",
  "id",
  "image-rendering",
  "in",
  "in2",
  "intercept",
  "k",
  "k1",
  "k2",
  "k3",
  "k4",
  "kerning",
  "keypoints",
  "keysplines",
  "keytimes",
  "lang",
  "lengthadjust",
  "letter-spacing",
  "kernelmatrix",
  "kernelunitlength",
  "lighting-color",
  "local",
  "marker-end",
  "marker-mid",
  "marker-start",
  "markerheight",
  "markerunits",
  "markerwidth",
  "maskcontentunits",
  "maskunits",
  "max",
  "mask",
  "mask-type",
  "media",
  "method",
  "mode",
  "min",
  "name",
  "numoctaves",
  "offset",
  "operator",
  "opacity",
  "order",
  "orient",
  "orientation",
  "origin",
  "overflow",
  "paint-order",
  "path",
  "pathlength",
  "patterncontentunits",
  "patterntransform",
  "patternunits",
  "pointer-events",
  "points",
  "preservealpha",
  "preserveaspectratio",
  "primitiveunits",
  "r",
  "rx",
  "ry",
  "radius",
  "refx",
  "refy",
  "repeatcount",
  "repeatdur",
  "restart",
  "result",
  "rotate",
  "scale",
  "seed",
  "shape-rendering",
  "slope",
  "specularconstant",
  "specularexponent",
  "spreadmethod",
  "startoffset",
  "stddeviation",
  "stitchtiles",
  "stop-color",
  "stop-opacity",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke",
  "stroke-width",
  "style",
  "surfacescale",
  "systemlanguage",
  "tabindex",
  "tablevalues",
  "targetx",
  "targety",
  "transform",
  "transform-origin",
  "text-anchor",
  "text-decoration",
  "text-orientation",
  "text-rendering",
  "textlength",
  "type",
  "u1",
  "u2",
  "unicode",
  "values",
  "vector-effect",
  "viewbox",
  "visibility",
  "version",
  "vert-adv-y",
  "vert-origin-x",
  "vert-origin-y",
  "width",
  "word-spacing",
  "wrap",
  "writing-mode",
  "xchannelselector",
  "ychannelselector",
  "x",
  "x1",
  "x2",
  "xmlns",
  "y",
  "y1",
  "y2",
  "z",
  "zoomandpan"
]);
var mathMl = freeze([
  "accent",
  "accentunder",
  "align",
  "bevelled",
  "close",
  "columnalign",
  "columnlines",
  "columnspacing",
  "columnspan",
  "denomalign",
  "depth",
  "dir",
  "display",
  "displaystyle",
  "encoding",
  "fence",
  "frame",
  "height",
  "href",
  "id",
  "largeop",
  "length",
  "linethickness",
  "lquote",
  "lspace",
  "mathbackground",
  "mathcolor",
  "mathsize",
  "mathvariant",
  "maxsize",
  "minsize",
  "movablelimits",
  "notation",
  "numalign",
  "open",
  "rowalign",
  "rowlines",
  "rowspacing",
  "rowspan",
  "rspace",
  "rquote",
  "scriptlevel",
  "scriptminsize",
  "scriptsizemultiplier",
  "selection",
  "separator",
  "separators",
  "stretchy",
  "subscriptshift",
  "supscriptshift",
  "symmetric",
  "voffset",
  "width",
  "xmlns"
]);
var xml = freeze([
  "xlink:href",
  "xml:id",
  "xlink:title",
  "xml:space",
  "xmlns:xlink"
]);
var MUSTACHE_EXPR = seal(/{{[\w\W]*|^[\w\W]*}}/g);
var ERB_EXPR = seal(/<%[\w\W]*|^[\w\W]*%>/g);
var TMPLIT_EXPR = seal(/\${[\w\W]*/g);
var TMPL_MARKER = seal(/{{|}}|\${|<%|%>/);
var NON_WHITESPACE = seal(/[^\t\n\f\r ]/);
var NUL = seal(/\u0000/g);
var DATA_ATTR = seal(/^data-[\-\w.\u00B7-\uFFFF]+$/);
var ARIA_ATTR = seal(/^aria-[\-\w]+$/);
var IS_ALLOWED_URI = seal(/^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i);
var IS_SCRIPT_OR_DATA = seal(/^(?:\w+script|data):/i);
var ATTR_WHITESPACE = seal(/[\u0000-\u0020\u00A0\u1680\u180E\u2000-\u2029\u205F\u3000]/g);
var DOCTYPE_NAME = seal(/^html$/i);
var CUSTOM_ELEMENT = seal(/^[a-z][.\w]*(-[.\w]+)+$/i);
var ELEMENT_MARKUP_PROBE = seal(/<[/\w!]/g);
var COMMENT_MARKUP_PROBE = seal(/<[/\w]/g);
var COMMENT_UNSAFE = seal(/<[/\w]|^-?>|--!?>|<!-$/g);
var FALLBACK_TAG_CLOSE = seal(/<\/no(script|embed|frames)/i);
var SELF_CLOSING_TAG = seal(/\/>/i);
var ATTR_VALUE_BREAKOUT = seal(/((--!?|])>)|<\/(style|script|title|xmp|textarea|noscript|iframe|noembed|noframes)/i);
var LEADING_WHITESPACE = seal(/^[\r\n\t ]+/);
var NODE_TYPE = {
  element: 1,
  text: 3,
  processingInstruction: 7,
  comment: 8,
  document: 9,
  documentFragment: 11
};
var LITERAL_TEXT_ELEMENTS = freeze(addToSet({}, [
  "style",
  "script",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "plaintext",
  "noscript"
]));
var ESCAPABLE_TEXT_ELEMENTS = freeze(addToSet({}, ["textarea", "title"]));
var VOID_ELEMENTS = freeze(addToSet({}, [
  "area",
  "base",
  "basefont",
  "bgsound",
  "br",
  "col",
  "embed",
  "frame",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]));
var getGlobal = function getGlobal2() {
  return typeof window === "undefined" ? null : window;
};
var _createTrustedTypesPolicy = function _createTrustedTypesPolicy2(trustedTypes, purifyHostElement) {
  if (typeof trustedTypes !== "object" || typeof trustedTypes.createPolicy !== "function") return null;
  let suffix = null;
  const ATTR_NAME = "data-tt-policy-suffix";
  if (purifyHostElement && purifyHostElement.hasAttribute(ATTR_NAME)) suffix = purifyHostElement.getAttribute(ATTR_NAME);
  const policyName = "dompurify" + (suffix ? "#" + suffix : "");
  try {
    return trustedTypes.createPolicy(policyName, {
      createHTML(html2) {
        return html2;
      },
      createScriptURL(scriptUrl) {
        return scriptUrl;
      }
    });
  } catch (_) {
    console.warn("TrustedTypes policy " + policyName + " could not be created.");
    return null;
  }
};
var _createHooksMap = function _createHooksMap2() {
  return {
    afterSanitizeAttributes: [],
    afterSanitizeElements: [],
    afterSanitizeShadowDOM: [],
    beforeSanitizeAttributes: [],
    beforeSanitizeElements: [],
    beforeSanitizeShadowDOM: [],
    uponSanitizeAttribute: [],
    uponSanitizeElement: [],
    uponSanitizeShadowNode: []
  };
};
var _resolveSetOption = function _resolveSetOption2(cfg, key, fallback, options) {
  return objectHasOwnProperty(cfg, key) && arrayIsArray(cfg[key]) ? addToSet(options.base ? cloneSet(options.base) : {}, cfg[key], options.transform) : fallback;
};
var _resolveObjectOption = function _resolveObjectOption2(cfg, key, fallback) {
  const value = objectHasOwnProperty(cfg, key) ? cfg[key] : void 0;
  return value && typeof value === "object" ? clone(value) : fallback;
};
function createDOMPurify() {
  let window2 = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : getGlobal();
  const DOMPurify = (root) => createDOMPurify(root);
  DOMPurify.version = "3.5.1";
  DOMPurify.removed = [];
  if (!window2 || !window2.document || window2.document.nodeType !== NODE_TYPE.document || !window2.Element) {
    DOMPurify.isSupported = false;
    return DOMPurify;
  }
  let document2 = window2.document;
  const originalDocument = document2;
  const currentScript = originalDocument.currentScript;
  const HTMLTemplateElement = window2.HTMLTemplateElement, Node2 = window2.Node, Element = window2.Element, NodeFilter = window2.NodeFilter, DOMParser2 = window2.DOMParser, MutationObserver = window2.MutationObserver, trustedTypes = window2.trustedTypes;
  const ElementPrototype = Element.prototype;
  const remove = lookupGetter(ElementPrototype, "remove");
  const removeChild = lookupGetter(ElementPrototype, "removeChild");
  const removeAttributeNode = lookupGetter(ElementPrototype, "removeAttributeNode");
  const getNextSibling = lookupGetter(ElementPrototype, "nextSibling");
  const getChildNodes = lookupGetter(ElementPrototype, "childNodes");
  const getParentNode = lookupGetter(ElementPrototype, "parentNode");
  const getShadowRoot = lookupGetter(ElementPrototype, "shadowRoot");
  const getAttributes = lookupGetter(ElementPrototype, "attributes");
  const getNodeType = Node2 && Node2.prototype ? lookupGetter(Node2.prototype, "nodeType") : null;
  const getNodeName = Node2 && Node2.prototype ? lookupGetter(Node2.prototype, "nodeName") : null;
  const getOwnerDocument = Node2 && Node2.prototype ? lookupGetter(Node2.prototype, "ownerDocument") : null;
  const _readNodeType = function _readNodeType2(node) {
    return getNodeType ? getNodeType(node) : node.nodeType;
  };
  const _readNodeName = function _readNodeName2(node) {
    return getNodeName ? getNodeName(node) : node.nodeName;
  };
  const getNamespaceURI = lookupAccessor(ElementPrototype, "namespaceURI");
  const _readNamespaceURI = function _readNamespaceURI2(element) {
    return getNamespaceURI ? getNamespaceURI(element) : element.namespaceURI;
  };
  const _readAttributes = function _readAttributes2(node) {
    return _readNodeType(node) === NODE_TYPE.element ? getAttributes(node) : null;
  };
  if (typeof HTMLTemplateElement === "function") {
    const template = document2.createElement("template");
    if (template.content && template.content.ownerDocument) document2 = template.content.ownerDocument;
  }
  let trustedTypesPolicy;
  let emptyHTML = "";
  let defaultTrustedTypesPolicy;
  let defaultTrustedTypesPolicyResolved = false;
  let IN_TRUSTED_TYPES_POLICY = 0;
  const _assertNotInTrustedTypesPolicy = function _assertNotInTrustedTypesPolicy2() {
    if (IN_TRUSTED_TYPES_POLICY > 0) throw typeErrorCreate('A configured TRUSTED_TYPES_POLICY callback (createHTML or createScriptURL) must not call DOMPurify.sanitize, as that causes infinite recursion. Do not pass a policy whose callbacks wrap DOMPurify as TRUSTED_TYPES_POLICY; see the "DOMPurify and Trusted Types" section of the README.');
  };
  const _createTrustedHTML = function _createTrustedHTML2(html2) {
    _assertNotInTrustedTypesPolicy();
    IN_TRUSTED_TYPES_POLICY++;
    try {
      return trustedTypesPolicy.createHTML(html2);
    } finally {
      IN_TRUSTED_TYPES_POLICY--;
    }
  };
  const _signOutput = function _signOutput2(html2) {
    return trustedTypesPolicy && RETURN_TRUSTED_TYPE ? _createTrustedHTML(html2) : html2;
  };
  const _createTrustedScriptURL = function _createTrustedScriptURL2(scriptUrl) {
    _assertNotInTrustedTypesPolicy();
    IN_TRUSTED_TYPES_POLICY++;
    try {
      return trustedTypesPolicy.createScriptURL(scriptUrl);
    } finally {
      IN_TRUSTED_TYPES_POLICY--;
    }
  };
  const _getDefaultTrustedTypesPolicy = function _getDefaultTrustedTypesPolicy2() {
    if (!defaultTrustedTypesPolicyResolved) {
      defaultTrustedTypesPolicy = _createTrustedTypesPolicy(trustedTypes, currentScript);
      defaultTrustedTypesPolicyResolved = true;
    }
    return defaultTrustedTypesPolicy;
  };
  const _document = document2, implementation = _document.implementation, createNodeIterator = _document.createNodeIterator, createDocumentFragment = _document.createDocumentFragment, getElementsByTagName = _document.getElementsByTagName;
  const importNode = originalDocument.importNode;
  let hooks = _createHooksMap();
  DOMPurify.isSupported = typeof entries === "function" && typeof getParentNode === "function" && implementation && implementation.createHTMLDocument !== void 0;
  const MUSTACHE_EXPR$1 = MUSTACHE_EXPR, ERB_EXPR$1 = ERB_EXPR, TMPLIT_EXPR$1 = TMPLIT_EXPR, DATA_ATTR$1 = DATA_ATTR, ARIA_ATTR$1 = ARIA_ATTR, IS_SCRIPT_OR_DATA$1 = IS_SCRIPT_OR_DATA, ATTR_WHITESPACE$1 = ATTR_WHITESPACE, CUSTOM_ELEMENT$1 = CUSTOM_ELEMENT;
  let IS_ALLOWED_URI$1 = IS_ALLOWED_URI;
  let ALLOWED_TAGS = null;
  const DEFAULT_ALLOWED_TAGS = addToSet({}, [
    ...html$1,
    ...svg$1,
    ...svgFilters,
    ...mathMl$1,
    ...text
  ]);
  let ALLOWED_ATTR = null;
  const DEFAULT_ALLOWED_ATTR = addToSet({}, [
    ...html,
    ...svg,
    ...mathMl,
    ...xml
  ]);
  let CUSTOM_ELEMENT_HANDLING = null;
  let FORBID_TAGS = null;
  let FORBID_ATTR = null;
  const EXTRA_ELEMENT_HANDLING = Object.seal(create(null, {
    tagCheck: {
      writable: true,
      configurable: false,
      enumerable: true,
      value: null
    },
    attributeCheck: {
      writable: true,
      configurable: false,
      enumerable: true,
      value: null
    }
  }));
  let ALLOW_ARIA_ATTR = true;
  let ALLOW_DATA_ATTR = true;
  let ALLOW_UNKNOWN_PROTOCOLS = false;
  let ALLOW_SELF_CLOSE_IN_ATTR = true;
  let SAFE_FOR_TEMPLATES = false;
  let SAFE_FOR_XML = true;
  let WHOLE_DOCUMENT = false;
  let SET_CONFIG = false;
  let SET_CONFIG_ALLOWED_TAGS = null;
  let SET_CONFIG_ALLOWED_ATTR = null;
  let FORCE_BODY = false;
  let RETURN_DOM = false;
  let RETURN_DOM_FRAGMENT = false;
  let RETURN_TRUSTED_TYPE = false;
  let SANITIZE_DOM = true;
  let SANITIZE_NAMED_PROPS = false;
  const SANITIZE_NAMED_PROPS_PREFIX = "user-content-";
  let KEEP_CONTENT = true;
  let IN_PLACE = false;
  let IN_PLACE_VISITED = null;
  let IN_PLACE_RETURNS = null;
  let USE_PROFILES = false;
  let FORBID_CONTENTS = null;
  const DEFAULT_FORBID_CONTENTS = addToSet({}, [
    "annotation-xml",
    "audio",
    "colgroup",
    "desc",
    "foreignobject",
    "head",
    "iframe",
    "math",
    "mi",
    "mn",
    "mo",
    "ms",
    "mtext",
    "noembed",
    "noframes",
    "noscript",
    "plaintext",
    "script",
    "selectedcontent",
    "style",
    "svg",
    "template",
    "thead",
    "title",
    "video",
    "xmp"
  ]);
  let DATA_URI_TAGS = null;
  const DEFAULT_DATA_URI_TAGS = addToSet({}, [
    "audio",
    "video",
    "img",
    "source",
    "image",
    "track"
  ]);
  let URI_SAFE_ATTRIBUTES = null;
  const DEFAULT_URI_SAFE_ATTRIBUTES = addToSet({}, [
    "alt",
    "class",
    "for",
    "id",
    "label",
    "name",
    "pattern",
    "placeholder",
    "role",
    "summary",
    "title",
    "value",
    "style",
    "xmlns"
  ]);
  const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";
  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
  let NAMESPACE = HTML_NAMESPACE;
  let IS_EMPTY_INPUT = false;
  let ALLOWED_NAMESPACES = null;
  const DEFAULT_ALLOWED_NAMESPACES = addToSet({}, [
    MATHML_NAMESPACE,
    SVG_NAMESPACE,
    HTML_NAMESPACE
  ], stringToString);
  const DEFAULT_MATHML_TEXT_INTEGRATION_POINTS = freeze(addToSet({}, [
    "mi",
    "mo",
    "mn",
    "ms",
    "mtext"
  ]));
  let MATHML_TEXT_INTEGRATION_POINTS = null;
  const DEFAULT_HTML_INTEGRATION_POINTS = freeze(addToSet({}, ["annotation-xml"]));
  let HTML_INTEGRATION_POINTS = null;
  const DEFAULT_CUSTOM_ELEMENT_HANDLING = freeze(create(null));
  const COMMON_SVG_AND_HTML_ELEMENTS = addToSet({}, [
    "title",
    "style",
    "font",
    "a",
    "script"
  ]);
  let PARSER_MEDIA_TYPE = null;
  const SUPPORTED_PARSER_MEDIA_TYPES = ["application/xhtml+xml", "text/html"];
  const DEFAULT_PARSER_MEDIA_TYPE = "text/html";
  let transformCaseFunc = null;
  let CONFIG = null;
  let ACTIVE_CONFIG = null;
  const formElement = document2.createElement("form");
  const isRegexOrFunction = function isRegexOrFunction2(testValue) {
    return testValue instanceof RegExp || testValue instanceof Function;
  };
  const _parseConfig = function _parseConfig2() {
    let cfg = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
    if (!cfg || typeof cfg !== "object") cfg = {};
    cfg = clone(cfg);
    PARSER_MEDIA_TYPE = SUPPORTED_PARSER_MEDIA_TYPES.indexOf(cfg.PARSER_MEDIA_TYPE) === -1 ? DEFAULT_PARSER_MEDIA_TYPE : cfg.PARSER_MEDIA_TYPE;
    transformCaseFunc = PARSER_MEDIA_TYPE === "application/xhtml+xml" ? stringToString : stringToLowerCase;
    ALLOWED_TAGS = _resolveSetOption(cfg, "ALLOWED_TAGS", DEFAULT_ALLOWED_TAGS, { transform: transformCaseFunc });
    ALLOWED_ATTR = _resolveSetOption(cfg, "ALLOWED_ATTR", DEFAULT_ALLOWED_ATTR, { transform: transformCaseFunc });
    ALLOWED_NAMESPACES = _resolveSetOption(cfg, "ALLOWED_NAMESPACES", DEFAULT_ALLOWED_NAMESPACES, { transform: stringToString });
    URI_SAFE_ATTRIBUTES = _resolveSetOption(cfg, "ADD_URI_SAFE_ATTR", DEFAULT_URI_SAFE_ATTRIBUTES, {
      transform: transformCaseFunc,
      base: DEFAULT_URI_SAFE_ATTRIBUTES
    });
    DATA_URI_TAGS = _resolveSetOption(cfg, "ADD_DATA_URI_TAGS", DEFAULT_DATA_URI_TAGS, {
      transform: transformCaseFunc,
      base: DEFAULT_DATA_URI_TAGS
    });
    FORBID_CONTENTS = _resolveSetOption(cfg, "FORBID_CONTENTS", DEFAULT_FORBID_CONTENTS, { transform: transformCaseFunc });
    FORBID_TAGS = _resolveSetOption(cfg, "FORBID_TAGS", create(null), { transform: transformCaseFunc });
    FORBID_ATTR = _resolveSetOption(cfg, "FORBID_ATTR", create(null), { transform: transformCaseFunc });
    USE_PROFILES = objectHasOwnProperty(cfg, "USE_PROFILES") ? cfg.USE_PROFILES && typeof cfg.USE_PROFILES === "object" ? clone(cfg.USE_PROFILES) : cfg.USE_PROFILES : false;
    ALLOW_ARIA_ATTR = cfg.ALLOW_ARIA_ATTR !== false;
    ALLOW_DATA_ATTR = cfg.ALLOW_DATA_ATTR !== false;
    ALLOW_UNKNOWN_PROTOCOLS = cfg.ALLOW_UNKNOWN_PROTOCOLS || false;
    ALLOW_SELF_CLOSE_IN_ATTR = cfg.ALLOW_SELF_CLOSE_IN_ATTR !== false;
    SAFE_FOR_TEMPLATES = cfg.SAFE_FOR_TEMPLATES || false;
    SAFE_FOR_XML = cfg.SAFE_FOR_XML !== false;
    WHOLE_DOCUMENT = cfg.WHOLE_DOCUMENT || false;
    RETURN_DOM = cfg.RETURN_DOM || false;
    RETURN_DOM_FRAGMENT = cfg.RETURN_DOM_FRAGMENT || false;
    RETURN_TRUSTED_TYPE = cfg.RETURN_TRUSTED_TYPE || false;
    FORCE_BODY = cfg.FORCE_BODY || false;
    SANITIZE_DOM = cfg.SANITIZE_DOM !== false;
    SANITIZE_NAMED_PROPS = cfg.SANITIZE_NAMED_PROPS || false;
    KEEP_CONTENT = cfg.KEEP_CONTENT !== false;
    IN_PLACE = cfg.IN_PLACE || false;
    IS_ALLOWED_URI$1 = isRegex(cfg.ALLOWED_URI_REGEXP) ? cfg.ALLOWED_URI_REGEXP : IS_ALLOWED_URI;
    NAMESPACE = typeof cfg.NAMESPACE === "string" ? cfg.NAMESPACE : HTML_NAMESPACE;
    MATHML_TEXT_INTEGRATION_POINTS = _resolveObjectOption(cfg, "MATHML_TEXT_INTEGRATION_POINTS", DEFAULT_MATHML_TEXT_INTEGRATION_POINTS);
    HTML_INTEGRATION_POINTS = _resolveObjectOption(cfg, "HTML_INTEGRATION_POINTS", DEFAULT_HTML_INTEGRATION_POINTS);
    const customElementHandling = _resolveObjectOption(cfg, "CUSTOM_ELEMENT_HANDLING", DEFAULT_CUSTOM_ELEMENT_HANDLING);
    CUSTOM_ELEMENT_HANDLING = create(null);
    if (objectHasOwnProperty(customElementHandling, "tagNameCheck") && isRegexOrFunction(customElementHandling.tagNameCheck)) CUSTOM_ELEMENT_HANDLING.tagNameCheck = customElementHandling.tagNameCheck;
    if (objectHasOwnProperty(customElementHandling, "attributeNameCheck") && isRegexOrFunction(customElementHandling.attributeNameCheck)) CUSTOM_ELEMENT_HANDLING.attributeNameCheck = customElementHandling.attributeNameCheck;
    if (objectHasOwnProperty(customElementHandling, "allowCustomizedBuiltInElements") && typeof customElementHandling.allowCustomizedBuiltInElements === "boolean") CUSTOM_ELEMENT_HANDLING.allowCustomizedBuiltInElements = customElementHandling.allowCustomizedBuiltInElements;
    seal(CUSTOM_ELEMENT_HANDLING);
    if (SAFE_FOR_TEMPLATES) ALLOW_DATA_ATTR = false;
    if (RETURN_DOM_FRAGMENT) RETURN_DOM = true;
    if (USE_PROFILES) {
      if ((objectHasOwnProperty(cfg, "ALLOWED_TAGS") || objectHasOwnProperty(cfg, "ALLOWED_ATTR")) && typeof console !== "undefined" && typeof console.warn === "function") console.warn("DOMPurify: USE_PROFILES overrides ALLOWED_TAGS and ALLOWED_ATTR. Do not use these options together.");
      ALLOWED_TAGS = addToSet({}, text);
      ALLOWED_ATTR = create(null);
      if (USE_PROFILES.html === true) {
        addToSet(ALLOWED_TAGS, html$1);
        addToSet(ALLOWED_ATTR, html);
      }
      if (USE_PROFILES.svg === true) {
        addToSet(ALLOWED_TAGS, svg$1);
        addToSet(ALLOWED_ATTR, svg);
        addToSet(ALLOWED_ATTR, xml);
      }
      if (USE_PROFILES.svgFilters === true) {
        addToSet(ALLOWED_TAGS, svgFilters);
        addToSet(ALLOWED_ATTR, svg);
        addToSet(ALLOWED_ATTR, xml);
      }
      if (USE_PROFILES.mathMl === true) {
        addToSet(ALLOWED_TAGS, mathMl$1);
        addToSet(ALLOWED_ATTR, mathMl);
        addToSet(ALLOWED_ATTR, xml);
      }
    }
    EXTRA_ELEMENT_HANDLING.tagCheck = null;
    EXTRA_ELEMENT_HANDLING.attributeCheck = null;
    if (objectHasOwnProperty(cfg, "ADD_TAGS")) {
      if (typeof cfg.ADD_TAGS === "function") EXTRA_ELEMENT_HANDLING.tagCheck = cfg.ADD_TAGS;
      else if (arrayIsArray(cfg.ADD_TAGS)) {
        if (ALLOWED_TAGS === DEFAULT_ALLOWED_TAGS) ALLOWED_TAGS = cloneSet(ALLOWED_TAGS);
        addToSet(ALLOWED_TAGS, cfg.ADD_TAGS, transformCaseFunc);
      }
    }
    if (objectHasOwnProperty(cfg, "ADD_ATTR")) {
      if (typeof cfg.ADD_ATTR === "function") EXTRA_ELEMENT_HANDLING.attributeCheck = cfg.ADD_ATTR;
      else if (arrayIsArray(cfg.ADD_ATTR)) {
        if (ALLOWED_ATTR === DEFAULT_ALLOWED_ATTR) ALLOWED_ATTR = cloneSet(ALLOWED_ATTR);
        addToSet(ALLOWED_ATTR, cfg.ADD_ATTR, transformCaseFunc);
      }
    }
    if (objectHasOwnProperty(cfg, "ADD_FORBID_CONTENTS") && arrayIsArray(cfg.ADD_FORBID_CONTENTS)) {
      if (FORBID_CONTENTS === DEFAULT_FORBID_CONTENTS) FORBID_CONTENTS = cloneSet(FORBID_CONTENTS);
      addToSet(FORBID_CONTENTS, cfg.ADD_FORBID_CONTENTS, transformCaseFunc);
    }
    if (KEEP_CONTENT) ALLOWED_TAGS["#text"] = true;
    if (WHOLE_DOCUMENT) addToSet(ALLOWED_TAGS, [
      "html",
      "head",
      "body"
    ]);
    if (ALLOWED_TAGS.table) {
      ALLOWED_TAGS.tbody = true;
      delete FORBID_TAGS.tbody;
    }
    if (cfg.TRUSTED_TYPES_POLICY) {
      if (typeof cfg.TRUSTED_TYPES_POLICY.createHTML !== "function") throw typeErrorCreate('TRUSTED_TYPES_POLICY configuration option must provide a "createHTML" hook.');
      if (typeof cfg.TRUSTED_TYPES_POLICY.createScriptURL !== "function") throw typeErrorCreate('TRUSTED_TYPES_POLICY configuration option must provide a "createScriptURL" hook.');
      const previousTrustedTypesPolicy = trustedTypesPolicy;
      trustedTypesPolicy = cfg.TRUSTED_TYPES_POLICY;
      try {
        emptyHTML = _createTrustedHTML("");
      } catch (error) {
        trustedTypesPolicy = previousTrustedTypesPolicy;
        throw error;
      }
    } else if (cfg.TRUSTED_TYPES_POLICY === null) {
      trustedTypesPolicy = void 0;
      emptyHTML = "";
    } else {
      if (trustedTypesPolicy === void 0) trustedTypesPolicy = _getDefaultTrustedTypesPolicy();
      if (trustedTypesPolicy && typeof emptyHTML === "string") emptyHTML = _createTrustedHTML("");
    }
    CONFIG = freeze(cfg);
  };
  const ALL_SVG_TAGS = addToSet({}, [
    ...svg$1,
    ...svgFilters,
    ...svgDisallowed
  ]);
  const ALL_MATHML_TAGS = addToSet({}, [...mathMl$1, ...mathMlDisallowed]);
  const _checkSvgNamespace = function _checkSvgNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === HTML_NAMESPACE) return tagName === "svg";
    if (parentNamespace === MATHML_NAMESPACE) return tagName === "svg" && (parentTagName === "annotation-xml" || MATHML_TEXT_INTEGRATION_POINTS[parentTagName]);
    return Boolean(ALL_SVG_TAGS[tagName]);
  };
  const _checkMathMlNamespace = function _checkMathMlNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === HTML_NAMESPACE) return tagName === "math";
    if (parentNamespace === SVG_NAMESPACE) return tagName === "math" && HTML_INTEGRATION_POINTS[parentTagName];
    return Boolean(ALL_MATHML_TAGS[tagName]);
  };
  const _checkHtmlNamespace = function _checkHtmlNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === SVG_NAMESPACE && !HTML_INTEGRATION_POINTS[parentTagName]) return false;
    if (parentNamespace === MATHML_NAMESPACE && !MATHML_TEXT_INTEGRATION_POINTS[parentTagName]) return false;
    return !ALL_MATHML_TAGS[tagName] && (COMMON_SVG_AND_HTML_ELEMENTS[tagName] || !ALL_SVG_TAGS[tagName]);
  };
  const _checkValidNamespace = function _checkValidNamespace2(element) {
    const elementNamespace = _readNamespaceURI(element);
    const tagName = stringToLowerCase(_readNodeName(element));
    const parentNode = getParentNode(element);
    let parentNamespace = NAMESPACE;
    let parentTagName = "template";
    if (parentNode && _readNodeType(parentNode) === NODE_TYPE.element) {
      parentNamespace = _readNamespaceURI(parentNode);
      parentTagName = stringToLowerCase(_readNodeName(parentNode));
    }
    if (!ALLOWED_NAMESPACES[elementNamespace]) return false;
    if (elementNamespace === SVG_NAMESPACE) return _checkSvgNamespace(tagName, parentNamespace, parentTagName);
    if (elementNamespace === MATHML_NAMESPACE) return _checkMathMlNamespace(tagName, parentNamespace, parentTagName);
    if (elementNamespace === HTML_NAMESPACE) return _checkHtmlNamespace(tagName, parentNamespace, parentTagName);
    return PARSER_MEDIA_TYPE === "application/xhtml+xml";
  };
  const _forceRemove = function _forceRemove2(node) {
    arrayPush(DOMPurify.removed, { element: node });
    _unmarkVisited(node);
    try {
      getParentNode(node).removeChild(node);
    } catch (_) {
      remove(node);
      if (!getParentNode(node)) throw typeErrorCreate("a node selected for removal could not be detached from its tree and cannot be safely returned; refusing to sanitize in place");
    }
  };
  const _stripAttributeNode = function _stripAttributeNode2(element, attribute, name) {
    try {
      removeAttributeNode(element, attribute);
    } catch (_) {
      try {
        element.removeAttribute(name);
      } catch (_2) {
      }
    }
  };
  const _neutralizeRoot = function _neutralizeRoot2(root) {
    _neutralizeSubtree(root);
    const childNodes = getChildNodes(root);
    if (childNodes) arrayForEach(arraySlice(childNodes), (child) => {
      try {
        removeChild(root, child);
      } catch (_) {
      }
    });
    if (_readNodeType(root) === NODE_TYPE.element) _stripAttributes(root, false);
  };
  const _removeAttribute = function _removeAttribute2(name, element, attr) {
    if (!attr) try {
      attr = element.getAttributeNode(name);
    } catch (_) {
      attr = null;
    }
    arrayPush(DOMPurify.removed, {
      attribute: attr || null,
      from: element
    });
    if (attr) _stripAttributeNode(element, attr, name);
    else try {
      element.removeAttribute(name);
    } catch (_) {
    }
    if (name === "is") {
      if (RETURN_DOM || RETURN_DOM_FRAGMENT) try {
        _forceRemove(element);
      } catch (_) {
      }
      else try {
        element.setAttribute(name, "");
      } catch (_) {
      }
    }
  };
  const _stripAttributes = function _stripAttributes2(element, keepAllowed) {
    const attributes = getAttributes(element);
    if (!attributes) return;
    for (let i = attributes.length - 1; i >= 0; --i) {
      const attribute = attributes[i];
      const name = attribute && attribute.name;
      if (typeof name === "string" && !(keepAllowed && ALLOWED_ATTR[transformCaseFunc(name)])) _stripAttributeNode(element, attribute, name);
    }
  };
  const _walkTree = function _walkTree2(root, visit) {
    let intoShadow = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : false;
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (visit(node) === false) continue;
      if (intoShadow && _readNodeType(node) === NODE_TYPE.element) {
        const shadowRoot = getShadowRoot(node);
        if (_isDocumentFragment(shadowRoot)) stack.push(shadowRoot);
      }
      const childNodes = getChildNodes(node);
      if (childNodes) for (let i = childNodes.length - 1; i >= 0; --i) stack.push(childNodes[i]);
    }
  };
  const _neutralizeSubtree = function _neutralizeSubtree2(root) {
    _walkTree(root, (node) => {
      if (_readNodeType(node) === NODE_TYPE.element) _stripAttributes(node, true);
    });
  };
  const _collectLiveNodes = function _collectLiveNodes2(root) {
    const nodes = [];
    _walkTree(root, (node) => {
      nodes.push(node);
    }, true);
    return nodes;
  };
  const _observeMirrorTargets = function _observeMirrorTargets2(before) {
    let observer = null;
    if (!MutationObserver) return observer;
    arrayForEach(before, (node) => {
      if (_readNodeType(node) === NODE_TYPE.element && transformCaseFunc(_readNodeName(node)) === "selectedcontent") {
        observer = observer || new MutationObserver(() => void 0);
        observer.observe(node, { childList: true });
      }
    });
    return observer;
  };
  const _neutralizeMirrorCopies = function _neutralizeMirrorCopies2(observer) {
    arrayForEach(observer.takeRecords(), (record) => {
      arrayForEach(record.addedNodes, _neutralizeSubtree);
      arrayForEach(record.removedNodes, _neutralizeSubtree);
    });
    observer.disconnect();
  };
  const _neutralizeEscapedElements = function _neutralizeEscapedElements2(root, before) {
    const reachable = setCreate();
    arrayForEach(_collectLiveNodes(root), (node) => {
      if (_readNodeType(node) === NODE_TYPE.element) setAdd(reachable, node);
    });
    arrayForEach(before, (node) => {
      if (_readNodeType(node) === NODE_TYPE.element && !setHas(reachable, node)) _stripAttributes(node, true);
    });
  };
  const _neutralizeDiscarded = function _neutralizeDiscarded2(root, before) {
    let rootRemoved = false;
    arrayForEach(DOMPurify.removed, (entry) => {
      if (entry.element) {
        rootRemoved = rootRemoved || entry.element === root;
        _neutralizeSubtree(entry.element);
      }
    });
    _neutralizeEscapedElements(root, before);
    return rootRemoved;
  };
  const _failClosed = function _failClosed2(root, before) {
    _neutralizeRoot(root);
    _neutralizeDiscarded(root, before);
  };
  const MAX_UNVISITED_ROUNDS = 8;
  const _sanitizeUnvisitedNodes = function _sanitizeUnvisitedNodes2(root, before) {
    const visited = IN_PLACE_VISITED;
    let original = null;
    const getOriginal = () => {
      if (!original) {
        original = setCreate();
        arrayForEach(before, (beforeNode) => {
          setAdd(original, beforeNode);
        });
      }
      return original;
    };
    for (let round = 0; ; round++) {
      const live2 = _collectLiveNodes(root);
      const containers = [root];
      let pending = false;
      arrayForEach(live2, (node) => {
        if (_readNodeType(node) === NODE_TYPE.documentFragment) arrayPush(containers, node);
        else if (!pending && !setHas(visited, node)) pending = setHas(getOriginal(), node);
      });
      if (!pending) return;
      if (round >= MAX_UNVISITED_ROUNDS) throw typeErrorCreate("the tree kept changing during in-place sanitization; refusing to return it");
      arrayForEach(containers, (container, index) => {
        _sanitizeUnvisitedIn(container, index > 0, root, getOriginal());
      });
    }
  };
  const _sanitizeUnvisitedIn = function _sanitizeUnvisitedIn2(container, inShadow, root, original) {
    const iterator = _createNodeIterator(container);
    let node;
    while (node = iterator.nextNode()) {
      if (!setHas(original, node) || setHas(IN_PLACE_VISITED, node)) continue;
      if (inShadow) _executeHooks(hooks.uponSanitizeShadowNode, node, null);
      _sanitizeNode(node, root);
    }
  };
  const _markVisited = function _markVisited2(node) {
    if (!IN_PLACE_VISITED) return;
    setAdd(IN_PLACE_VISITED, node);
    const returns = mapGet(IN_PLACE_RETURNS, node);
    if (returns === void 0) return;
    if (returns >= MAX_UNVISITED_ROUNDS) throw typeErrorCreate("the tree kept changing during in-place sanitization; refusing to return it");
    mapSet(IN_PLACE_RETURNS, node, returns + 1);
  };
  const _unmarkVisited = function _unmarkVisited2(node) {
    if (!IN_PLACE_VISITED) return;
    setDelete(IN_PLACE_VISITED, node);
    if (mapGet(IN_PLACE_RETURNS, node) === void 0) mapSet(IN_PLACE_RETURNS, node, 0);
  };
  const _isPatchLinkageAttribute = function _isPatchLinkageAttribute2(lcName, lcTag) {
    if (!SAFE_FOR_XML) return false;
    if (lcName === "patchsrc") return true;
    return lcName === "for" && lcTag !== "label" && lcTag !== "output";
  };
  const _neutralizePatchLinkage = function _neutralizePatchLinkage2(root) {
    if (!SAFE_FOR_XML) return;
    _walkTree(root, (node) => {
      const nodeType = _readNodeType(node);
      if (nodeType === NODE_TYPE.processingInstruction || nodeType === NODE_TYPE.comment && regExpTest(COMMENT_MARKUP_PROBE, node.data)) {
        try {
          remove(node);
        } catch (_) {
        }
        return false;
      }
      if (nodeType === NODE_TYPE.element) {
        const element = node;
        const lcTag = transformCaseFunc(_readNodeName(node));
        try {
          if (element.hasAttribute && element.hasAttribute("patchsrc")) element.removeAttribute("patchsrc");
          if (element.hasAttribute && element.hasAttribute("for") && _isPatchLinkageAttribute("for", lcTag)) element.removeAttribute("for");
        } catch (_) {
        }
      }
      return true;
    });
  };
  const _initDocument = function _initDocument2(dirty) {
    let doc = null;
    let leadingWhitespace = null;
    if (FORCE_BODY) dirty = "<remove></remove>" + dirty;
    else {
      const matches = stringMatch(dirty, LEADING_WHITESPACE);
      leadingWhitespace = matches && matches[0];
    }
    if (PARSER_MEDIA_TYPE === "application/xhtml+xml" && NAMESPACE === HTML_NAMESPACE) dirty = '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>' + dirty + "</body></html>";
    const dirtyPayload = trustedTypesPolicy ? _createTrustedHTML(dirty) : dirty;
    if (NAMESPACE === HTML_NAMESPACE) try {
      doc = new DOMParser2().parseFromString(dirtyPayload, PARSER_MEDIA_TYPE);
    } catch (_) {
    }
    if (!doc || !doc.documentElement) {
      doc = implementation.createDocument(NAMESPACE, "template", null);
      try {
        doc.documentElement.innerHTML = IS_EMPTY_INPUT ? emptyHTML : dirtyPayload;
      } catch (_) {
      }
    }
    const body = doc.body || doc.documentElement;
    if (dirty && leadingWhitespace) body.insertBefore(document2.createTextNode(leadingWhitespace), body.childNodes[0] || null);
    if (NAMESPACE === HTML_NAMESPACE) return getElementsByTagName.call(doc, WHOLE_DOCUMENT ? "html" : "body")[0];
    return WHOLE_DOCUMENT ? doc.documentElement : body;
  };
  const _createNodeIterator = function _createNodeIterator2(root) {
    let characterDataOnly = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : false;
    const doc = getOwnerDocument ? getOwnerDocument(root) : root.ownerDocument;
    return createNodeIterator.call(doc || root, root, (characterDataOnly ? 0 : NodeFilter.SHOW_ELEMENT) | NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_PROCESSING_INSTRUCTION | NodeFilter.SHOW_CDATA_SECTION, null);
  };
  const _stripTemplateExpressions = function _stripTemplateExpressions2(value) {
    value = stringReplace(value, MUSTACHE_EXPR$1, " ");
    value = stringReplace(value, ERB_EXPR$1, " ");
    value = stringReplace(value, TMPLIT_EXPR$1, " ");
    return value;
  };
  const _scrubTemplateExpressions2 = function _scrubTemplateExpressions(node) {
    var _node$querySelectorAl;
    _scrubOwnCharacterData(node);
    const templates = (_node$querySelectorAl = node.querySelectorAll) === null || _node$querySelectorAl === void 0 ? void 0 : _node$querySelectorAl.call(node, "template");
    if (templates) arrayForEach(templates, (tmpl) => {
      if (_isDocumentFragment(tmpl.content)) _scrubTemplateExpressions2(tmpl.content);
    });
  };
  const TABLE_STRUCTURE = "table,tbody,thead,tfoot,tr,colgroup";
  const TABLE_CONTENT = addToSet({}, [
    "caption",
    "colgroup",
    "col",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "td",
    "th",
    "style",
    "script",
    "template"
  ]);
  const _fosterTableContent = function _fosterTableContent2(root) {
    var _root$querySelectorAl;
    if (PARSER_MEDIA_TYPE === "application/xhtml+xml") return;
    const structures = (_root$querySelectorAl = root.querySelectorAll) === null || _root$querySelectorAl === void 0 ? void 0 : _root$querySelectorAl.call(root, TABLE_STRUCTURE);
    if (!structures || structures.length === 0) return;
    arrayForEach(structures, (structure) => {
      arrayForEach(arraySlice(getChildNodes(structure)), (child) => {
        const nodeType = _readNodeType(child);
        if (!(nodeType === NODE_TYPE.text ? regExpTest(NON_WHITESPACE, child.data) : nodeType === NODE_TYPE.element && !TABLE_CONTENT[stringToLowerCase(_readNodeName(child))])) return;
        let table = structure;
        while (table && stringToLowerCase(_readNodeName(table)) !== "table") table = table === root ? null : getParentNode(table);
        const tableParent = table && table !== root ? getParentNode(table) : null;
        if (tableParent) try {
          tableParent.insertBefore(child, table);
        } catch (_) {
        }
      });
    });
  };
  const _scrubOwnCharacterData = function _scrubOwnCharacterData2(node) {
    _fosterTableContent(node);
    node.normalize();
    const walker = _createNodeIterator(node, true);
    let previousText = null;
    let currentNode = walker.nextNode();
    while (currentNode) {
      let data = currentNode.data;
      if (regExpTest(NUL, data)) {
        data = stringReplace(data, NUL, "");
        currentNode.data = data;
      }
      if (regExpTest(TMPL_MARKER, data)) {
        data = _stripTemplateExpressions(data);
        currentNode.data = data;
      }
      if (data && _readNodeType(currentNode) === NODE_TYPE.text) {
        if (previousText) {
          const tail = previousText.data;
          const boundary = tail[tail.length - 1] + data[0];
          if (regExpTest(TMPL_MARKER, boundary)) previousText.data = _stripTemplateExpressions(tail + data[0]);
        }
        previousText = currentNode;
      }
      currentNode = walker.nextNode();
    }
  };
  const _isClobbered = function _isClobbered2(element) {
    const realTagName = getNodeName ? getNodeName(element) : null;
    if (typeof realTagName !== "string") return false;
    if (transformCaseFunc(realTagName) !== "form") return false;
    return typeof element.nodeName !== "string" || typeof element.textContent !== "string" || typeof element.removeChild !== "function" || element.attributes !== getAttributes(element) || typeof element.removeAttribute !== "function" || typeof element.removeAttributeNode !== "function" || typeof element.getAttributeNode !== "function" || typeof element.setAttribute !== "function" || typeof element.namespaceURI !== "string" || typeof element.insertBefore !== "function" || typeof element.hasChildNodes !== "function" || element.nodeType !== getNodeType(element) || element.childNodes !== getChildNodes(element);
  };
  const _nodeTypeOf = function _nodeTypeOf2(value) {
    if (!getNodeType || typeof value !== "object" || value === null) return null;
    try {
      const nodeType = getNodeType(value);
      return typeof nodeType === "number" ? nodeType : null;
    } catch (_) {
      return null;
    }
  };
  const _isDocumentFragment = function _isDocumentFragment2(value) {
    return _nodeTypeOf(value) === NODE_TYPE.documentFragment;
  };
  const _isNode = function _isNode2(value) {
    return _nodeTypeOf(value) !== null;
  };
  function _executeHooks(hooks2, currentNode, data) {
    if (hooks2.length === 0) return;
    arrayForEach(hooks2, (hook) => {
      hook.call(DOMPurify, currentNode, data, CONFIG);
    });
  }
  const _isMalformedElement = function _isMalformedElement2(currentNode, tagName) {
    const isVoid = Boolean(VOID_ELEMENTS[tagName]);
    const literal = Boolean(LITERAL_TEXT_ELEMENTS[tagName]);
    if (!isVoid && !literal && !ESCAPABLE_TEXT_ELEMENTS[tagName]) return false;
    if (_readNamespaceURI(currentNode) !== HTML_NAMESPACE) return false;
    if (isVoid) return currentNode.hasChildNodes();
    if (_isNode(currentNode.firstElementChild)) return true;
    return literal && typeof currentNode.textContent === "string" && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.textContent);
  };
  const _isUnsafeNode = function _isUnsafeNode2(currentNode, tagName, nodeType, root) {
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.element && !(tagName === "body" && getParentNode(currentNode) === root) && currentNode.hasChildNodes() && !_isNode(currentNode.firstElementChild) && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.textContent) && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.innerHTML)) return true;
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.element && _isMalformedElement(currentNode, tagName)) return true;
    if (nodeType === NODE_TYPE.processingInstruction) return true;
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.comment && regExpTest(COMMENT_UNSAFE, currentNode.data)) return true;
    return false;
  };
  const _matchesNameCheck = function _matchesNameCheck2(check, name) {
    if (check instanceof RegExp) return regExpTest(check, name);
    if (check instanceof Function) {
      for (var _len = arguments.length, args = new Array(_len > 2 ? _len - 2 : 0), _key = 2; _key < _len; _key++) args[_key - 2] = arguments[_key];
      return Boolean(check(name, ...args));
    }
    return false;
  };
  const _sanitizeDisallowedNode = function _sanitizeDisallowedNode2(currentNode, tagName, root) {
    if (!FORBID_TAGS[tagName] && _isBasicCustomElement(tagName) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, tagName)) return false;
    if (KEEP_CONTENT && !FORBID_CONTENTS[tagName] && !FORBID_CONTENTS[stringToLowerCase(tagName)]) {
      const parentNode = getParentNode(currentNode);
      const childNodes = getChildNodes(currentNode);
      if (childNodes && parentNode && currentNode !== root) {
        const childCount = childNodes.length;
        for (let i = childCount - 1; i >= 0; --i) parentNode.insertBefore(childNodes[i], getNextSibling(currentNode));
      }
    }
    _forceRemove(currentNode);
    return true;
  };
  const _forkSharedAllowlist = function _forkSharedAllowlist2(hookList, set, defaultSet, setConfigSet) {
    if (hookList.length === 0) return set;
    return set === defaultSet || set === setConfigSet ? cloneSet(set) : set;
  };
  const _handleHookDetachedNode = function _handleHookDetachedNode2(currentNode, root) {
    if (currentNode === root || getParentNode(currentNode) !== null) return false;
    if (IN_PLACE) _neutralizeSubtree(currentNode);
    _unmarkVisited(currentNode);
    return true;
  };
  const _sanitizeElements = function _sanitizeElements2(currentNode, root) {
    _markVisited(currentNode);
    _executeHooks(hooks.beforeSanitizeElements, currentNode, null);
    if (_handleHookDetachedNode(currentNode, root)) return true;
    if (_isClobbered(currentNode)) {
      _forceRemove(currentNode);
      return true;
    }
    const tagName = transformCaseFunc(_readNodeName(currentNode));
    const nodeType = _readNodeType(currentNode);
    ALLOWED_TAGS = _forkSharedAllowlist(hooks.uponSanitizeElement, ALLOWED_TAGS, DEFAULT_ALLOWED_TAGS, SET_CONFIG_ALLOWED_TAGS);
    _executeHooks(hooks.uponSanitizeElement, currentNode, {
      tagName,
      allowedTags: ALLOWED_TAGS
    });
    if (_handleHookDetachedNode(currentNode, root)) return true;
    if (_isUnsafeNode(currentNode, tagName, nodeType, root)) {
      _forceRemove(currentNode);
      return true;
    }
    if ((FORBID_TAGS[tagName] || !(EXTRA_ELEMENT_HANDLING.tagCheck instanceof Function && EXTRA_ELEMENT_HANDLING.tagCheck(tagName)) && !ALLOWED_TAGS[tagName]) && _sanitizeDisallowedNode(currentNode, tagName, root)) return true;
    if (nodeType === NODE_TYPE.element && !_checkValidNamespace(currentNode)) {
      _forceRemove(currentNode);
      return true;
    }
    if ((tagName === "noscript" || tagName === "noembed" || tagName === "noframes") && regExpTest(FALLBACK_TAG_CLOSE, currentNode.innerHTML)) {
      _forceRemove(currentNode);
      return true;
    }
    if (SAFE_FOR_TEMPLATES && nodeType === NODE_TYPE.text) {
      const text2 = currentNode.textContent;
      const content = _stripTemplateExpressions(text2);
      if (text2 !== content) {
        arrayPush(DOMPurify.removed, { element: currentNode.cloneNode() });
        currentNode.textContent = content;
      }
    }
    _executeHooks(hooks.afterSanitizeElements, currentNode, null);
    return _handleHookDetachedNode(currentNode, root);
  };
  const _isValidAttribute = function _isValidAttribute2(lcTag, lcName, value) {
    if (FORBID_ATTR[lcName]) return false;
    if (_isPatchLinkageAttribute(lcName, lcTag)) return false;
    if (SANITIZE_DOM && (lcName === "id" || lcName === "name") && (value in document2 || value in formElement)) return false;
    const nameIsPermitted = ALLOWED_ATTR[lcName] || EXTRA_ELEMENT_HANDLING.attributeCheck instanceof Function && EXTRA_ELEMENT_HANDLING.attributeCheck(lcName, lcTag);
    if (ALLOW_DATA_ATTR && regExpTest(DATA_ATTR$1, lcName)) return true;
    if (ALLOW_ARIA_ATTR && regExpTest(ARIA_ATTR$1, lcName)) return true;
    if (!nameIsPermitted) return _isBasicCustomElement(lcTag) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, lcTag) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.attributeNameCheck, lcName, lcTag) || lcName === "is" && CUSTOM_ELEMENT_HANDLING.allowCustomizedBuiltInElements && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, value);
    if (URI_SAFE_ATTRIBUTES[lcName]) return true;
    const compactValue = stringReplace(value, ATTR_WHITESPACE$1, "");
    if (regExpTest(IS_ALLOWED_URI$1, compactValue)) return true;
    if ((lcName === "src" || lcName === "xlink:href" || lcName === "href") && lcTag !== "script" && stringIndexOf(value, "data:") === 0 && DATA_URI_TAGS[lcTag]) return true;
    if (ALLOW_UNKNOWN_PROTOCOLS && !regExpTest(IS_SCRIPT_OR_DATA$1, compactValue)) return true;
    return !value;
  };
  const RESERVED_CUSTOM_ELEMENT_NAMES = addToSet({}, [
    "annotation-xml",
    "color-profile",
    "font-face",
    "font-face-format",
    "font-face-name",
    "font-face-src",
    "font-face-uri",
    "missing-glyph"
  ]);
  const _isBasicCustomElement = function _isBasicCustomElement2(tagName) {
    return !RESERVED_CUSTOM_ELEMENT_NAMES[stringToLowerCase(tagName)] && regExpTest(CUSTOM_ELEMENT$1, tagName);
  };
  const _applyTrustedTypesToAttribute = function _applyTrustedTypesToAttribute2(lcTag, lcName, namespaceURI, value) {
    if (trustedTypesPolicy && typeof trustedTypes === "object" && typeof trustedTypes.getAttributeType === "function" && !namespaceURI) switch (trustedTypes.getAttributeType(lcTag, lcName)) {
      case "TrustedHTML":
        return _createTrustedHTML(value);
      case "TrustedScriptURL":
        return _createTrustedScriptURL(value);
    }
    return value;
  };
  const _setAttributeValue = function _setAttributeValue2(currentNode, name, namespaceURI, value) {
    try {
      if (namespaceURI) currentNode.setAttributeNS(namespaceURI, name, value);
      else currentNode.setAttribute(name, value);
      if (_isClobbered(currentNode)) {
        _forceRemove(currentNode);
        return false;
      }
      return true;
    } catch (_) {
      _removeAttribute(name, currentNode);
      return false;
    }
  };
  const _isUnsafeAttributeValue = function _isUnsafeAttributeValue2(name, value) {
    if (SAFE_FOR_XML && regExpTest(ATTR_VALUE_BREAKOUT, value)) return true;
    return stringToLowerCase(name) === "attributename" && stringIndexOf(value, "href") !== -1;
  };
  const _sanitizeAttributes = function _sanitizeAttributes2(currentNode, root) {
    _executeHooks(hooks.beforeSanitizeAttributes, currentNode, null);
    if (_handleHookDetachedNode(currentNode, root)) return;
    const attributes = _readAttributes(currentNode);
    if (!attributes || _isClobbered(currentNode)) return;
    ALLOWED_ATTR = _forkSharedAllowlist(hooks.uponSanitizeAttribute, ALLOWED_ATTR, DEFAULT_ALLOWED_ATTR, SET_CONFIG_ALLOWED_ATTR);
    const hookEvent = {
      attrName: "",
      attrValue: "",
      keepAttr: true,
      allowedAttributes: ALLOWED_ATTR,
      forceKeepAttr: void 0
    };
    let l = attributes.length;
    const lcTag = transformCaseFunc(_readNodeName(currentNode));
    while (l--) {
      const attr = attributes[l];
      if (!attr) continue;
      const name = attr.name, namespaceURI = attr.namespaceURI, attrValue = attr.value;
      const lcName = transformCaseFunc(name);
      const initValue = attrValue;
      let value = name === "value" ? initValue : stringTrim(initValue);
      let recreatedNamedProp = false;
      hookEvent.attrName = lcName;
      hookEvent.attrValue = value;
      hookEvent.keepAttr = true;
      hookEvent.forceKeepAttr = void 0;
      _executeHooks(hooks.uponSanitizeAttribute, currentNode, hookEvent);
      value = hookEvent.attrValue;
      if (SANITIZE_NAMED_PROPS && (lcName === "id" || lcName === "name") && stringIndexOf(value, SANITIZE_NAMED_PROPS_PREFIX) !== 0) {
        _removeAttribute(name, currentNode, attr);
        value = SANITIZE_NAMED_PROPS_PREFIX + value;
        recreatedNamedProp = true;
      }
      if (_isUnsafeAttributeValue(name, value)) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      if (hookEvent.forceKeepAttr) continue;
      if (!hookEvent.keepAttr) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      if (!ALLOW_SELF_CLOSE_IN_ATTR && regExpTest(SELF_CLOSING_TAG, value)) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      if (SAFE_FOR_TEMPLATES) value = _stripTemplateExpressions(value);
      if (!_isValidAttribute(lcTag, lcName, value)) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      value = _applyTrustedTypesToAttribute(lcTag, lcName, namespaceURI, value);
      if (value !== initValue) {
        if (_setAttributeValue(currentNode, name, namespaceURI, value) && recreatedNamedProp) arrayPop(DOMPurify.removed);
      }
    }
    _executeHooks(hooks.afterSanitizeAttributes, currentNode, null);
    _handleHookDetachedNode(currentNode, root);
  };
  const _sanitizeNode = function _sanitizeNode2(node, root) {
    _sanitizeElements(node, root);
    _sanitizeAttributes(node, root);
    if (_isDocumentFragment(node.content)) _sanitizeShadowDOM2(node.content);
  };
  const _sanitizeShadowDOM2 = function _sanitizeShadowDOM(fragment) {
    let shadowNode = null;
    const shadowIterator = _createNodeIterator(fragment);
    _executeHooks(hooks.beforeSanitizeShadowDOM, fragment, null);
    while (shadowNode = shadowIterator.nextNode()) {
      _executeHooks(hooks.uponSanitizeShadowNode, shadowNode, null);
      _sanitizeNode(shadowNode, fragment);
      if (_readNodeType(shadowNode) === NODE_TYPE.element) {
        const innerSr = getShadowRoot(shadowNode);
        if (_isDocumentFragment(innerSr)) {
          _sanitizeAttachedShadowRoots(innerSr);
          _sanitizeShadowDOM2(innerSr);
        }
      }
    }
    if (SAFE_FOR_TEMPLATES) _scrubOwnCharacterData(fragment);
    _executeHooks(hooks.afterSanitizeShadowDOM, fragment, null);
  };
  const _sanitizeAttachedShadowRoots = function _sanitizeAttachedShadowRoots2(root) {
    const stack = [{
      node: root,
      shadow: null
    }];
    while (stack.length > 0) {
      const item = stack.pop();
      if (item.shadow) {
        _sanitizeShadowDOM2(item.shadow);
        continue;
      }
      const node = item.node;
      const isElement = _readNodeType(node) === NODE_TYPE.element;
      const childNodes = getChildNodes(node);
      if (childNodes) for (let i = childNodes.length - 1; i >= 0; --i) stack.push({
        node: childNodes[i],
        shadow: null
      });
      if (isElement) {
        const rootName = getNodeName ? getNodeName(node) : null;
        if (typeof rootName === "string" && transformCaseFunc(rootName) === "template") {
          const content = node.content;
          if (_isDocumentFragment(content)) stack.push({
            node: content,
            shadow: null
          });
        }
      }
      if (isElement) {
        const sr = getShadowRoot(node);
        if (_isDocumentFragment(sr)) stack.push({
          node: null,
          shadow: sr
        }, {
          node: sr,
          shadow: null
        });
      }
    }
  };
  const _sanitize = function _sanitize2(dirty) {
    let cfg = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    let body = null;
    let importedNode = null;
    let currentNode = null;
    let returnNode = null;
    IS_EMPTY_INPUT = !dirty;
    if (IS_EMPTY_INPUT) dirty = "<!-->";
    if (typeof dirty !== "string" && !_isNode(dirty)) {
      dirty = stringifyValue(dirty);
      if (typeof dirty !== "string") throw typeErrorCreate("dirty is not a string, aborting");
    }
    if (!DOMPurify.isSupported) return dirty;
    if (SET_CONFIG) {
      ALLOWED_TAGS = SET_CONFIG_ALLOWED_TAGS;
      ALLOWED_ATTR = SET_CONFIG_ALLOWED_ATTR;
    } else _parseConfig(cfg);
    ACTIVE_CONFIG = CONFIG;
    DOMPurify.removed = [];
    const inPlace = IN_PLACE && typeof dirty !== "string" && _isNode(dirty);
    let inPlaceNodes = [];
    const outerVisited = IN_PLACE_VISITED;
    const outerReturns = IN_PLACE_RETURNS;
    if (inPlace) {
      _neutralizePatchLinkage(dirty);
      inPlaceNodes = _collectLiveNodes(dirty);
      const nn = _readNodeName(dirty);
      if (typeof nn === "string") {
        const tagName = transformCaseFunc(nn);
        if (!ALLOWED_TAGS[tagName] || FORBID_TAGS[tagName]) {
          _failClosed(dirty, inPlaceNodes);
          throw typeErrorCreate("root node is forbidden and cannot be sanitized in-place");
        }
      }
      if (_isClobbered(dirty)) {
        _failClosed(dirty, inPlaceNodes);
        throw typeErrorCreate("root node is clobbered and cannot be sanitized in-place");
      }
      IN_PLACE_VISITED = setCreate();
      IN_PLACE_RETURNS = mapCreate();
    } else if (_isNode(dirty)) {
      body = _initDocument("<!---->");
      const scratchDocument = body.ownerDocument;
      importedNode = scratchDocument.importNode(dirty, true);
      const isHtmlElement = importedNode.nodeType === NODE_TYPE.element && _readNamespaceURI(importedNode) === HTML_NAMESPACE;
      if (isHtmlElement && scratchDocument.body && importedNode.nodeName === "BODY") {
        scratchDocument.documentElement.replaceChild(importedNode, scratchDocument.body);
        body = importedNode;
      } else if (isHtmlElement && importedNode.nodeName === "HTML") {
        scratchDocument.replaceChild(importedNode, scratchDocument.documentElement);
        body = importedNode;
      } else body.appendChild(importedNode);
      _sanitizeAttachedShadowRoots(body);
    } else {
      if (!RETURN_DOM && !SAFE_FOR_TEMPLATES && !WHOLE_DOCUMENT && dirty.indexOf("<") === -1) return _signOutput(dirty);
      body = _initDocument(dirty);
      if (!body) return RETURN_DOM ? null : RETURN_TRUSTED_TYPE ? emptyHTML : "";
    }
    if (body && FORCE_BODY) _forceRemove(body.firstChild);
    const walkRoot = inPlace ? dirty : body;
    let mirrorObserver = null;
    try {
      if (inPlace) {
        mirrorObserver = _observeMirrorTargets(inPlaceNodes);
        _sanitizeAttachedShadowRoots(dirty);
      }
      const nodeIterator = _createNodeIterator(walkRoot);
      while (currentNode = nodeIterator.nextNode()) _sanitizeNode(currentNode, walkRoot);
      if (inPlace) _sanitizeUnvisitedNodes(dirty, inPlaceNodes);
    } catch (error) {
      if (inPlace) _failClosed(dirty, inPlaceNodes);
      throw error;
    } finally {
      if (mirrorObserver) _neutralizeMirrorCopies(mirrorObserver);
      IN_PLACE_VISITED = outerVisited;
      IN_PLACE_RETURNS = outerReturns;
    }
    if (inPlace) {
      if (_neutralizeDiscarded(dirty, inPlaceNodes)) throw typeErrorCreate("a node selected for removal could not be safely returned; refusing to sanitize in place");
      if (SAFE_FOR_TEMPLATES) _scrubTemplateExpressions2(dirty);
      return dirty;
    }
    if (RETURN_DOM) {
      if (SAFE_FOR_TEMPLATES) _scrubTemplateExpressions2(body);
      if (RETURN_DOM_FRAGMENT) {
        returnNode = createDocumentFragment.call(body.ownerDocument);
        while (body.firstChild) returnNode.appendChild(body.firstChild);
      } else returnNode = body;
      if (ALLOWED_ATTR.shadowroot || ALLOWED_ATTR.shadowrootmode) returnNode = importNode.call(originalDocument, returnNode, true);
      return returnNode;
    }
    if (SAFE_FOR_TEMPLATES) _scrubOwnCharacterData(body);
    let serializedHTML = WHOLE_DOCUMENT ? body.outerHTML : body.innerHTML;
    if (WHOLE_DOCUMENT && ALLOWED_TAGS["!doctype"] && body.ownerDocument && body.ownerDocument.doctype && body.ownerDocument.doctype.name && regExpTest(DOCTYPE_NAME, body.ownerDocument.doctype.name)) serializedHTML = "<!DOCTYPE " + body.ownerDocument.doctype.name + ">\n" + serializedHTML;
    return _signOutput(serializedHTML);
  };
  DOMPurify.sanitize = function(dirty) {
    let cfg = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    const outerConfig = ACTIVE_CONFIG;
    const outerTags = ALLOWED_TAGS;
    const outerAttr = ALLOWED_ATTR;
    const outerRemoved = DOMPurify.removed;
    ACTIVE_CONFIG = null;
    try {
      return _sanitize(dirty, cfg);
    } finally {
      ACTIVE_CONFIG = outerConfig;
      if (outerConfig) {
        if (!SET_CONFIG) _parseConfig(outerConfig);
        ALLOWED_TAGS = outerTags;
        ALLOWED_ATTR = outerAttr;
        DOMPurify.removed = outerRemoved;
      }
    }
  };
  DOMPurify.setConfig = function() {
    let cfg = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
    _parseConfig(cfg);
    SET_CONFIG = true;
    SET_CONFIG_ALLOWED_TAGS = ALLOWED_TAGS;
    SET_CONFIG_ALLOWED_ATTR = ALLOWED_ATTR;
  };
  DOMPurify.clearConfig = function() {
    CONFIG = null;
    SET_CONFIG = false;
    SET_CONFIG_ALLOWED_TAGS = null;
    SET_CONFIG_ALLOWED_ATTR = null;
    trustedTypesPolicy = defaultTrustedTypesPolicy;
    emptyHTML = "";
  };
  DOMPurify.isValidAttribute = function(tag, attr, value) {
    if (!CONFIG) _parseConfig({});
    const lcTag = transformCaseFunc(tag);
    const lcName = transformCaseFunc(attr);
    if (typeof value === "string" && (_isUnsafeAttributeValue(attr, value) || !ALLOW_SELF_CLOSE_IN_ATTR && regExpTest(SELF_CLOSING_TAG, value))) return false;
    return _isValidAttribute(lcTag, lcName, value);
  };
  DOMPurify.addHook = function(entryPoint, hookFunction) {
    if (typeof hookFunction !== "function") return;
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    arrayPush(hooks[entryPoint], hookFunction);
  };
  DOMPurify.removeHook = function(entryPoint, hookFunction) {
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    if (hookFunction !== void 0) {
      const index = arrayLastIndexOf(hooks[entryPoint], hookFunction);
      return index === -1 ? void 0 : arraySplice(hooks[entryPoint], index, 1)[0];
    }
    return arrayPop(hooks[entryPoint]);
  };
  DOMPurify.removeHooks = function(entryPoint) {
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    hooks[entryPoint] = [];
  };
  DOMPurify.removeAllHooks = function() {
    hooks = _createHooksMap();
  };
  return DOMPurify;
}
var purify_default = createDOMPurify();

// public/editor-api.js
var EDITOR_API = "https://arts-angels-editor.artsangelsnorthshore.workers.dev";

// editor/post-limits.js
var POST_FILE_BYTES = 20 * 1024 * 1024;
var POST_BODY_CHARS = 40 * 1024 * 1024;
var POST_DRAFT_WIRE_BYTES = 80 * 1024 * 1024;
var POST_DRAFT_PATH = /^(?:drafts\/[a-zA-Z0-9_-]{1,160}\.json|(?:meetings|cards)\/draft\.json)$/;

// editor/github.js
var encoder2 = new TextEncoder();
var decoder2 = new TextDecoder();
var encode = (value) => toBase64(encoder2.encode(typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n"));
var GitHubPosts = class {
  #session = "";
  constructor({ key, seed, clean, endpoint = EDITOR_API }) {
    this.endpoint = endpoint;
    this.key = key;
    this.seed = seed;
    this.clean = clean;
    this.drafts = /* @__PURE__ */ new Map();
    this.live = new Map(seed.map((p) => [p.id, p]));
    this.tree = /* @__PURE__ */ new Map();
  }
  async request(path, body, method = body ? "POST" : "GET") {
    const response = await fetch(`${this.endpoint}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.#session}` }, ...body ? { body: JSON.stringify(body) } : {} });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "The publishing service could not complete this request. Your changes remain in the editor.");
    return data;
  }
  async stageGalleryBlob(path, content) {
    this.requireConnection();
    const prepared = { encoding: GALLERY_MEDIA_PATH.test(path) ? "utf-8" : "base64", content };
    const response = await fetch(`${this.endpoint}/gallery/upload?path=${encodeURIComponent(path)}`, { method: "POST", headers: { "Content-Type": "application/vnd.aans.github-blob+json", Authorization: `Bearer ${this.#session}` }, body: JSON.stringify(prepared) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Photo upload failed. Your changes remain in the editor.");
    return data;
  }
  async stagePostBlob(path, content) {
    this.requireConnection();
    return this.request(`/post/upload?path=${encodeURIComponent(path)}`, { encoding: POST_DRAFT_PATH.test(path) ? "utf-8" : "base64", content });
  }
  async connect(session) {
    if (!session) throw new Error("Sign in to continue.");
    this.#session = session;
    try {
      await this.refresh();
    } catch (error) {
      this.#session = "";
      throw error;
    }
  }
  requireConnection() {
    if (!this.#session) throw new Error("Sign in again to save drafts or publish changes.");
  }
  async snapshot() {
    const data = await this.request("/snapshot");
    return { ...data, files: new Map(data.files) };
  }
  async readBlob(sha) {
    const blob = await this.request(`/blob/${sha}`);
    const bytes = fromBase64(blob.content.replace(/\s/g, ""));
    return JSON.parse(decoder2.decode(bytes));
  }
  async refresh() {
    this.requireConnection();
    const snapshot = await this.snapshot();
    const live2 = new Map(this.seed.filter((p) => snapshot.files.has(`posts/${p.source}`)).map((p) => [p.id, p]));
    const drafts = /* @__PURE__ */ new Map();
    for (const [path, sha] of snapshot.files) {
      if (/^posts\/[^/]+\.json$/.test(path)) {
        const post = await this.readBlob(sha);
        if (post.unpublished || post.deleted) live2.delete(post.id);
        else live2.set(post.id, post);
      }
      if (/^drafts\/[^/]+\.json$/.test(path)) {
        const id = path.slice(7, -5);
        const post = await decrypt(await this.readBlob(sha), this.key, `aans:draft:${id}`);
        if (post.id !== id) throw new Error("Draft identity could not be verified.");
        drafts.set(id, { post, revision: sha });
      }
    }
    this.live = live2;
    this.drafts = drafts;
    this.tree = snapshot.files;
  }
  async commit(message, changes, expected) {
    this.requireConnection();
    for (const change of changes) if (!Object.hasOwn(expected, change.path)) expected[change.path] = this.tree.get(change.path) || null;
    const result = await this.request("/commit", { message, changes, expected });
    for (const [path, sha] of result.files) {
      if (sha) this.tree.set(path, sha);
      else this.tree.delete(path);
    }
    if (result.deployment?.status === "failed") this.deploymentWarning = "Changes are saved, but site redeployment could not start. " + result.deployment.error + " Use Retry site deployment.";
    return { ...result, files: new Map(result.files) };
  }
  list() {
    const all = new Map([...this.live].map(([id, p]) => [id, { ...p, published: true, hasDraft: false }]));
    for (const [id, { post }] of this.drafts) {
      const live2 = this.live.get(id);
      all.set(id, { ...post, published: !!live2, hasDraft: !live2 || live2.updatedAt !== post.updatedAt });
    }
    return [...all.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  open(id) {
    const draft2 = this.drafts.get(id), live2 = this.live.get(id);
    if (!draft2 && !live2) throw new Error("Post not found.");
    return { post: draft2?.post || live2, revision: draft2?.revision || null, published: !!live2 };
  }
  async save(input) {
    this.requireConnection();
    const previous = input.id ? this.open(input.id).post : null;
    const title = input.title?.trim();
    if (!title || title.length > 250) throw new Error("Enter a title of 250 characters or fewer.");
    if (typeof input.body !== "string" || input.body.length > POST_BODY_CHARS) throw new Error("This post is too large. Use fewer attachments.");
    const id = previous?.id || crypto.randomUUID(), now = (/* @__PURE__ */ new Date()).toISOString();
    const draft2 = { id, title, body: this.clean(input.body), excerpt: "", author: previous?.author || "Arts Angels", date: previous?.date || now.slice(0, 10), url: previous?.url || `/${now.slice(0, 10).replaceAll("-", "/")}/${id}/`, source: previous?.source || `${id}.json`, updatedAt: now };
    const path = `drafts/${id}.json`;
    const expected = { [path]: input.revision || null, [`posts/${id}.json`]: this.tree.get(`posts/${id}.json`) || null };
    if (previous?.source?.endsWith(".md")) expected[`posts/${previous.source}`] = this.tree.get(`posts/${previous.source}`) || null;
    const envelope = JSON.stringify(await encrypt(draft2, this.key, `aans:draft:${id}`));
    const staged = await this.stagePostBlob(path, envelope);
    const result = await this.commit("Save encrypted blog draft", [staged], expected);
    const revision = result.files.get(path);
    this.drafts.set(id, { post: draft2, revision });
    return { draft: draft2, revision };
  }
  async mutate(action, id, revision) {
    this.requireConnection();
    const original = this.live.get(id), entry = this.drafts.get(id), draftPath = `drafts/${id}.json`, postPath = `posts/${id}.json`;
    const expected = { [draftPath]: entry?.revision || null, [postPath]: this.tree.get(postPath) || null };
    if (original?.source?.endsWith(".md")) expected[`posts/${original.source}`] = this.tree.get(`posts/${original.source}`) || null;
    if (action === "publish") {
      if (!entry || entry.revision !== revision) throw new Error("Save the latest draft before publishing.");
      const post = { ...entry.post };
      const doc = new DOMParser().parseFromString(this.clean(post.body), "text/html");
      const uploads = [];
      for (const element of doc.querySelectorAll('img[src^="data:"],a[href^="data:"]')) {
        const attribute = element.tagName === "IMG" ? "src" : "href";
        const match = element.getAttribute(attribute).match(/^data:(image\/(?:png|jpeg|gif|webp)|application\/pdf|text\/plain|application\/vnd.openxmlformats-officedocument.wordprocessingml.document);base64,([a-zA-Z0-9+/=]+)$/);
        if (!match) throw new Error("Unsupported attachment.");
        const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "application/pdf": "pdf", "text/plain": "txt", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx" }[match[1]];
        const path = `uploads/${id}/${crypto.randomUUID()}.${ext}`;
        uploads.push(await this.stagePostBlob(`public/${path}`, match[2]));
        element.setAttribute(attribute, `/${path}`);
      }
      post.body = doc.body.innerHTML;
      post.excerpt = (doc.body.textContent || "").replace(/\s+/g, " ").trim().slice(0, 220);
      const usedFiles = new Set([...doc.querySelectorAll("a[href],img[src]")].map((element) => element.getAttribute("href") || element.getAttribute("src")));
      const removedUploads = [...this.tree.keys()].filter((path) => path.startsWith(`public/uploads/${id}/`) && !usedFiles.has("/" + path.slice(7))).map((path) => ({ path, content: null }));
      const result = await this.commit("Publish blog post", [...uploads, ...removedUploads, { path: postPath, content: encode(post) }, { path: draftPath, content: encode(await encrypt(post, this.key, `aans:draft:${id}`)) }], expected);
      this.live.set(id, post);
      this.drafts.set(id, { post, revision: result.files.get(draftPath) });
      return { revision: result.files.get(draftPath), commit: result.commit };
    }
    if (action === "unpublish") {
      if (!original) throw new Error("Post is not published.");
      const draft2 = entry?.post || original;
      const result = await this.commit("Unpublish blog post", [{ path: postPath, content: encode({ id, unpublished: true }) }, ...!entry ? [{ path: draftPath, content: encode(await encrypt(draft2, this.key, `aans:draft:${id}`)) }] : []], expected);
      this.live.delete(id);
      if (!entry) this.drafts.set(id, { post: draft2, revision: result.files.get(draftPath) });
      return { revision: this.drafts.get(id).revision, commit: result.commit };
    }
    if (action === "delete") {
      const paths = [postPath, draftPath, ...[...this.tree.keys()].filter((path) => path.startsWith(`public/uploads/${id}/`))];
      const source = original?.source || entry?.post.source;
      if (source?.endsWith(".md")) {
        paths.push(`posts/${source}`);
        expected[`posts/${source}`] = this.tree.get(`posts/${source}`) || null;
      }
      const result = await this.commit("Delete blog post", paths.map((path) => ({ path, content: null })), expected);
      this.live.delete(id);
      this.drafts.delete(id);
      return { commit: result?.commit };
    }
    throw new Error("Unknown action.");
  }
};

// public/gallery-model.js
var identity = /^[A-Za-z0-9_-]{1,80}$/;
function validateGalleryCategories(categories = []) {
  if (!Array.isArray(categories) || categories.length > 100) throw new Error("Use up to 100 gallery categories.");
  const ids = /* @__PURE__ */ new Set(), names = /* @__PURE__ */ new Set();
  for (const category of categories) {
    const name = typeof category?.name === "string" ? category.name.trim().toLowerCase() : "";
    const scope = `${category?.parentId ?? ""}:${name}`;
    if (!category || typeof category.id !== "string" || !identity.test(category.id) || ids.has(category.id) || !name || category.name.length > 80 || names.has(scope)) throw new Error("Each category needs a unique name of 80 characters or fewer within its parent.");
    if (category.parentId !== void 0 && (typeof category.parentId !== "string" || !identity.test(category.parentId))) throw new Error("Invalid parent category.");
    if (category.eventKeys !== void 0 && (!Array.isArray(category.eventKeys) || category.eventKeys.length > 100 || new Set(category.eventKeys).size !== category.eventKeys.length || category.eventKeys.some((key) => typeof key !== "string" || !/^[\w-]{1,2048}$/.test(key)))) throw new Error("Invalid calendar event association.");
    ids.add(category.id);
    names.add(scope);
    if (category.photoAddedOrder !== void 0 && (!Number.isSafeInteger(category.photoAddedOrder) || category.photoAddedOrder < 1)) throw new Error("Invalid category upload order.");
  }
  for (const category of categories) {
    if (category.parentId !== void 0) {
      const parent = categories.find((item) => item.id === category.parentId);
      if (!parent || parent.parentId !== void 0 || parent.id === category.id) throw new Error("Subcategories must belong to a top-level category. Only one level is supported.");
    }
  }
  return categories;
}
function promoteGalleryUploads(value, previous) {
  const before = new Map((previous?.photos || []).map((photo) => [photo.id, photo.categoryId]));
  const receiving = new Set(value.photos.filter((photo) => photo.categoryId && (!before.has(photo.id) || before.get(photo.id) !== photo.categoryId)).map((photo) => photo.categoryId));
  let order = Math.max(0, ...(value.categories || []).map((category) => category.photoAddedOrder || 0));
  return { ...value, categories: (value.categories || []).map((category) => receiving.has(category.id) ? { ...category, photoAddedOrder: ++order } : category) };
}
function orderedGalleryCategories(categories) {
  const baseline = [...categories].reverse().filter((category) => !category.parentId).flatMap((parent) => [parent, ...[...categories].reverse().filter((child) => child.parentId === parent.id)]);
  return baseline.sort((a, b) => (b.photoAddedOrder || 0) - (a.photoAddedOrder || 0));
}
function galleryCategoryLabel(categories, category) {
  const parent = categories.find((item) => item.id === category.parentId);
  return parent ? `${parent.name} > ${category.name}` : category.name;
}
function galleryEventKey(event) {
  try {
    const url = new URL(event.url), key = url.searchParams.get("eid");
    return url.origin === "https://calendar.google.com" && /^\/calendar\/event\/?$/.test(url.pathname) && /^[\w-]{1,2048}$/.test(key || "") ? key : null;
  } catch {
    return null;
  }
}

// editor/gallery.js
var GALLERY_PATH = "public/gallery/photos.json";
var GALLERY_DRAFT = "gallery/draft.json";
var context2 = "aans:gallery:v1";
var encode2 = (value) => toBase64(new TextEncoder().encode(JSON.stringify(value)));
var imageData = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
var localImage = /^\/(?:assets\/[A-Za-z0-9_-]+|uploads\/gallery\/[a-f0-9-]{36})\.(?:png|jpe?g|gif|webp)$/;
function validateGallery(value, draft2 = false) {
  if (value?.version !== 1 || !Array.isArray(value.photos) || value.photos.length > 200) throw new Error("Invalid gallery.");
  const categories = validateGalleryCategories(value.categories);
  const categoryIds = new Set(categories.map((category) => category.id));
  const ids = /* @__PURE__ */ new Set();
  let pending = 0, bytes = 0;
  for (const photo of value.photos) {
    if (!photo || !/^[A-Za-z0-9_-]{1,80}$/.test(photo.id) || ids.has(photo.id) || typeof photo.alt !== "string" || !photo.alt.trim() || photo.alt.length > 500 || typeof photo.src !== "string") throw new Error("Each photo needs a unique identity and a description of 500 characters or fewer.");
    ids.add(photo.id);
    if (photo.categoryId !== void 0 && !categoryIds.has(photo.categoryId)) throw new Error("Move photos out of a category before deleting it.");
    if (localImage.test(photo.src)) continue;
    if (draft2 && /^draft-image:[a-f0-9-]{36}$/.test(photo.src)) {
      const upload = photo.upload;
      if (!upload || photo.src !== "draft-image:" + upload.id || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(upload.type) || !Number.isSafeInteger(upload.size) || upload.size < 1 || upload.size > GALLERY_PHOTO_BYTES || !Array.isArray(upload.parts) || upload.parts.length && upload.parts.length !== Math.ceil(upload.size / GALLERY_PART_BYTES)) throw new Error("Invalid draft photo.");
      upload.parts.forEach((part, index) => {
        if (!part || part.path !== `gallery/media/${upload.id}/${index}.json` || !GALLERY_MEDIA_PATH.test(part.path) || !/^[a-f0-9]{40}$/.test(part.sha)) throw new Error("Invalid draft image part.");
      });
      pending++;
      bytes += upload.size;
      continue;
    }
    const match = draft2 && photo.src.match(imageData);
    if (!match) throw new Error("Choose a PNG, JPEG, GIF or WebP photo.");
    const size = atob(match[2]).length;
    if (size > GALLERY_PHOTO_BYTES) throw new Error("Each photo must be 20 MB or smaller.");
    pending++;
    bytes += size;
  }
  if (pending > GALLERY_BATCH_COUNT || bytes > GALLERY_BATCH_BYTES) throw new Error("Publish the current uploads before adding more. Each batch can contain up to 50 new photos totaling 200 MB.");
  return { ...value, categories };
}
function addGalleryCategory(value, name, parentId) {
  const next = { ...value, categories: [...value.categories ?? [], { id: crypto.randomUUID(), name: name.trim(), ...parentId ? { parentId } : {} }] };
  return validateGallery(next, true);
}
function deleteGalleryCategory(value, id) {
  if (value.categories?.some((category) => category.parentId === id)) throw new Error("Remove every subcategory before deleting its parent category.");
  if (value.photos.some((photo) => photo.categoryId === id)) throw new Error("Move or remove every photo in this category before deleting it.");
  return validateGallery({ ...value, categories: (value.categories ?? []).filter((category) => category.id !== id) }, true);
}
var GitHubGallery = class {
  constructor(backend) {
    this.backend = backend;
    this.expected = null;
    this.blobs = /* @__PURE__ */ new Map();
    this.urls = /* @__PURE__ */ new Map();
    this.stagedImages = /* @__PURE__ */ new Map();
    this.onProgress = () => {
    };
  }
  async open() {
    const { files } = await this.backend.snapshot();
    this.expected = { [GALLERY_PATH]: files.get(GALLERY_PATH) || null, [GALLERY_DRAFT]: files.get(GALLERY_DRAFT) || null };
    const live2 = this.expected[GALLERY_PATH] ? validateGallery(await this.backend.readBlob(this.expected[GALLERY_PATH])) : { version: 1, photos: [], categories: [] };
    this.value = this.expected[GALLERY_DRAFT] ? validateGallery(await decrypt(await this.backend.readBlob(this.expected[GALLERY_DRAFT]), this.backend.key, context2), true) : live2;
    return structuredClone(this.value);
  }
  addFile(file) {
    const id = crypto.randomUUID();
    this.blobs.set(id, file);
    return { id, src: "draft-image:" + id, alt: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 500) || "Gallery photo", upload: { id, type: file.type, size: file.size, parts: [] } };
  }
  async file(photo) {
    const upload = photo.upload;
    if (this.blobs.has(upload.id)) return this.blobs.get(upload.id);
    const pieces = [];
    for (let index = 0; index < upload.parts.length; index++) {
      const envelope = await this.backend.readBlob(upload.parts[index].sha);
      const { data } = await decrypt(envelope, this.backend.key, `${context2}:${upload.id}:${index}`);
      pieces.push(fromBase64(data));
    }
    const blob = new Blob(pieces, { type: upload.type });
    if (blob.size !== upload.size) throw new Error("This saved photo is incomplete. Reopen the gallery and try again.");
    this.blobs.set(upload.id, blob);
    return blob;
  }
  async preview(photo, base) {
    if (!photo.src.startsWith("draft-image:")) return photo.src.startsWith("/") ? new URL(photo.src.slice(1), base).href : photo.src;
    if (!this.urls.has(photo.upload.id)) this.urls.set(photo.upload.id, URL.createObjectURL(await this.file(photo)));
    return this.urls.get(photo.upload.id);
  }
  async save(value) {
    if (!this.expected) throw new Error("Reopen the gallery before saving.");
    const next = structuredClone(validateGallery(promoteGalleryUploads(value, this.value), true)), staged = [];
    for (let photoIndex = 0; photoIndex < next.photos.length; photoIndex++) {
      const photo = next.photos[photoIndex], legacy = photo.src.match(imageData);
      if (legacy) {
        const id = crypto.randomUUID(), file2 = new Blob([fromBase64(legacy[2])], { type: "image/" + legacy[1] });
        this.blobs.set(id, file2);
        photo.src = "draft-image:" + id;
        photo.upload = { id, type: file2.type, size: file2.size, parts: [] };
      }
      if (!photo.upload || photo.upload.parts.length) continue;
      const upload = photo.upload, file = await this.file(photo);
      for (let offset = 0, index = 0; offset < file.size; offset += GALLERY_PART_BYTES, index++) {
        this.onProgress(`Saving photo ${photoIndex + 1} of ${next.photos.length}\u2026`);
        const data = toBase64(new Uint8Array(await file.slice(offset, offset + GALLERY_PART_BYTES).arrayBuffer()));
        const envelope = await encrypt({ data }, this.backend.key, `${context2}:${upload.id}:${index}`);
        const item = await this.backend.stageGalleryBlob(`gallery/media/${upload.id}/${index}.json`, JSON.stringify(envelope));
        staged.push(item);
        upload.parts.push({ path: item.path, sha: item.sha });
      }
    }
    const result = await this.backend.commit("Save encrypted gallery draft", [...staged, { path: GALLERY_DRAFT, content: encode2(await encrypt(next, this.backend.key, context2)) }], { ...this.expected });
    this.expected[GALLERY_DRAFT] = result.files.get(GALLERY_DRAFT);
    this.value = next;
    return structuredClone(next);
  }
  async publish() {
    if (!this.expected?.[GALLERY_DRAFT]) throw new Error("Save the gallery draft before publishing.");
    if (this.value.photos.some((photo) => photo.src.startsWith("data:"))) await this.save(this.value);
    const value = structuredClone(validateGallery(this.value, true)), uploads = [];
    for (let index = 0; index < value.photos.length; index++) {
      const photo = value.photos[index];
      if (!photo.upload) continue;
      this.onProgress(`Publishing photo ${index + 1} of ${value.photos.length}\u2026`);
      const upload = photo.upload, file = await this.file(photo);
      if (!this.stagedImages.has(upload.id)) {
        const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[upload.type];
        const path = `public/uploads/gallery/${upload.id}.${ext}`;
        this.stagedImages.set(upload.id, await this.backend.stageGalleryBlob(path, toBase64(new Uint8Array(await file.arrayBuffer()))));
      }
      const staged = this.stagedImages.get(upload.id);
      uploads.push(staged);
      photo.src = "/" + staged.path.slice(7);
      delete photo.upload;
    }
    const result = await this.backend.commit("Publish gallery", [...uploads, { path: GALLERY_PATH, content: encode2(value) }, { path: GALLERY_DRAFT, content: encode2(await encrypt(value, this.backend.key, context2)) }], { ...this.expected });
    this.expected = { [GALLERY_PATH]: result.files.get(GALLERY_PATH), [GALLERY_DRAFT]: result.files.get(GALLERY_DRAFT) };
    this.value = value;
    return structuredClone(value);
  }
};
function mountGalleryEditor({ backend, base, task, message, onBack }) {
  const store = new GitHubGallery(backend);
  const section = document.createElement("section");
  section.id = "gallery-workspace";
  section.hidden = true;
  section.setAttribute("aria-label", "Edit gallery");
  section.innerHTML = `<div class="workspace-heading"><button type="button" id="gallery-back">\u2190 All news</button><span id="gallery-state"></span></div>
    <h1>Gallery</h1><p>Upload photos and add a short description for each image.</p>
    <div class="gallery-editor-tabs" role="tablist" aria-label="Gallery editing">
      <button type="button" id="gallery-photos-tab" role="tab" aria-controls="gallery-photo-panel" aria-selected="true">Photos</button>
      <button type="button" id="gallery-categories-tab" role="tab" aria-controls="gallery-category-panel" aria-selected="false" tabindex="-1">Categories</button>
    </div>
    <div id="gallery-category-panel" role="tabpanel" aria-labelledby="gallery-categories-tab" hidden>
    <section class="gallery-category-editor" aria-labelledby="gallery-categories-heading"><h2 id="gallery-categories-heading">Categories</h2>
    <p class="draft-note">Adding photos brings that category to the top without moving its children. Create optional subcategories and link photos to specific calendar events. A category must be empty before you can delete it.</p>
    <div class="gallery-category-create"><label for="gallery-category-name">New category</label><input id="gallery-category-name" maxlength="80" placeholder="Category name"><label for="gallery-category-parent">Inside</label><select id="gallery-category-parent"><option value="">Top level</option></select><button type="button" id="gallery-category-add">Add category</button></div>
    <ul id="gallery-categories"></ul></section></div>
    <div id="gallery-photo-panel" role="tabpanel" aria-labelledby="gallery-photos-tab">
    <button type="button" id="gallery-upload">Upload photos</button><input type="file" id="gallery-files" accept="${GALLERY_ACCEPT}" multiple hidden>
    <p class="draft-note">PNG, JPEG, GIF, WebP, HEIC or HEIF. HEIC and HEIF photos convert to JPEG automatically. Up to 20 MB per photo and 200 MB per batch (50 new photos).</p>
    <div id="gallery-photos" class="gallery-editor-grid"></div>
    </div><div class="post-actions"><button type="button" id="gallery-preview">Preview draft</button><button type="button" id="gallery-save">Save gallery draft</button><button type="button" id="gallery-publish" class="primary">Publish gallery</button></div>
    <p class="draft-note">Changes stay encrypted in drafts until you publish. The gallery updates after deployment finishes.</p>`;
  document.querySelector("#message").before(section);
  const launch = document.createElement("button");
  launch.type = "button";
  launch.id = "manage-gallery";
  launch.textContent = "Gallery";
  document.querySelector(".library-heading").append(launch);
  const $ = (selector) => section.querySelector(selector);
  store.onProgress = message;
  let value = null, dirty = false, calendarEvents = [], calendarReady = false, calendarSubscription;
  const calendarStatus = document.createElement("p");
  calendarStatus.className = "draft-note";
  calendarStatus.setAttribute("role", "status");
  $("#gallery-categories").before(calendarStatus);
  async function loadCalendar() {
    if (section.dataset.subscribed) {
      calendarSubscription?.refresh();
      return;
    }
    calendarStatus.textContent = "Loading calendar events\u2026";
    if (!window.artsCalendarFeed) {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL("calendar-feed.js", base).href;
        script.onload = resolve;
        script.onerror = () => reject(new Error("Calendar events could not be loaded."));
        document.head.append(script);
      });
    }
    if (section.dataset.subscribed) return;
    section.dataset.subscribed = "true";
    calendarSubscription = window.artsCalendarFeed.subscribe((data, saved) => {
      calendarEvents = data.events.filter((event) => galleryEventKey(event));
      calendarReady = true;
      calendarStatus.textContent = (saved ? "Showing saved events. " : "") + "Search by event title or date. Select each performance separately.";
      if (value && !document.activeElement?.closest(".gallery-category-row")) renderCategories();
    }, (error, hasData) => {
      calendarStatus.textContent = hasData ? "Showing saved events. Live updates are delayed." : "Calendar events are unavailable. Existing links are preserved; reopen the editor to retry.";
    });
  }
  const tabs = [$("#gallery-photos-tab"), $("#gallery-categories-tab")];
  function selectTab(index, focus = false) {
    if (index === 0 && value) render();
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    $("#gallery-photo-panel").hidden = index !== 0;
    $("#gallery-category-panel").hidden = index !== 1;
    if (focus) tabs[index].focus();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(index));
    tab.addEventListener("keydown", (event) => {
      let next;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") next = 1 - index;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = 1;
      else return;
      event.preventDefault();
      selectTab(next, true);
    });
  });
  const edited = () => {
    dirty = true;
    $("#gallery-state").textContent = "Unsaved changes";
  };
  function renderCategories() {
    const parentSelect = $("#gallery-category-parent"), previous = parentSelect.value;
    parentSelect.replaceChildren(new Option("Top level", ""));
    for (const category of value.categories.filter((item) => !item.parentId)) parentSelect.append(new Option(category.name, category.id));
    parentSelect.value = previous;
    $("#gallery-categories").replaceChildren();
    const ordered = value.categories.filter((item) => !item.parentId).flatMap((parent) => [parent, ...value.categories.filter((item) => item.parentId === parent.id)]);
    for (const category of ordered) {
      let eventLabel = function(event) {
        return event.title + " \xB7 " + window.artsCalendarFeed.when(event);
      }, renderChoices = function() {
        chosen.replaceChildren();
        results.replaceChildren();
        for (const key of category.eventKeys || []) {
          const event = calendarEvents.find((item2) => galleryEventKey(item2) === key);
          const item = document.createElement("li"), text2 = document.createElement("span");
          text2.textContent = event ? eventLabel(event) : "Linked event (outside the available calendar)";
          const unlink = document.createElement("button");
          unlink.type = "button";
          unlink.textContent = "Remove link";
          unlink.setAttribute("aria-label", "Remove link: " + text2.textContent);
          unlink.addEventListener("click", () => {
            category.eventKeys = category.eventKeys.filter((item2) => item2 !== key);
            edited();
            renderChoices();
            search.focus();
          });
          item.append(text2, unlink);
          chosen.append(item);
        }
        const query = search.value.trim().toLowerCase();
        if (!query) return;
        const matches = calendarEvents.filter((event) => !(category.eventKeys || []).includes(galleryEventKey(event)) && (eventLabel(event) + " " + event.start).toLowerCase().includes(query));
        for (const event of matches.slice(0, 30)) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = eventLabel(event);
          button.addEventListener("click", () => {
            category.eventKeys = [...category.eventKeys || [], galleryEventKey(event)];
            search.value = "";
            edited();
            renderChoices();
            search.focus();
          });
          results.append(button);
        }
        if (!matches.length) results.textContent = calendarReady ? "No matching events." : "Calendar events are loading or unavailable.";
        else if (matches.length > 30) results.append(document.createTextNode("Showing 30 events. Refine your search for more."));
      };
      const row = document.createElement("li");
      row.className = "gallery-category-row";
      row.dataset.categoryId = category.id;
      if (category.parentId) row.classList.add("gallery-subcategory-row");
      const count = value.photos.filter((photo) => photo.categoryId === category.id).length;
      const label = document.createElement("label");
      label.textContent = `${category.parentId ? "Subcategory" : "Category"} \xB7 ${count} photo${count === 1 ? "" : "s"}`;
      const name = document.createElement("input");
      name.value = category.name;
      name.maxLength = 80;
      name.required = true;
      name.setAttribute("aria-label", `Rename ${galleryCategoryLabel(value.categories, category)}`);
      name.addEventListener("input", () => {
        category.name = name.value;
        edited();
      });
      name.addEventListener("change", () => {
        try {
          validateGallery(value, true);
        } catch (error) {
          message(error.message);
        }
      });
      label.append(name);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.setAttribute("aria-label", `Delete category: ${category.name}`);
      const locked = count > 0 || value.categories.some((child) => child.parentId === category.id);
      remove.disabled = locked;
      remove.dataset.locked = String(locked);
      if (locked) remove.title = "Move or remove every photo and subcategory first.";
      remove.addEventListener("click", () => {
        try {
          value = deleteGalleryCategory(value, category.id);
          edited();
          render();
          $("#gallery-category-name").focus();
        } catch (error) {
          message(error.message);
        }
      });
      const links = document.createElement("div");
      links.className = "gallery-event-picker";
      const searchLabel = document.createElement("label");
      searchLabel.textContent = "Link calendar events (optional)";
      const search = document.createElement("input");
      search.type = "search";
      search.placeholder = "Search event title or date";
      search.setAttribute("aria-label", `Search events for ${galleryCategoryLabel(value.categories, category)}`);
      searchLabel.append(search);
      const chosen = document.createElement("ul"), results = document.createElement("div");
      results.className = "gallery-event-results";
      search.addEventListener("input", renderChoices);
      links.append(searchLabel, chosen, results);
      renderChoices();
      row.append(label, remove, links);
      $("#gallery-categories").append(row);
    }
  }
  function render() {
    renderCategories();
    $("#gallery-photos").replaceChildren();
    for (const photo of value.photos) {
      const card = document.createElement("div");
      card.className = "gallery-photo-card";
      const img = document.createElement("img");
      img.alt = photo.alt;
      store.preview(photo, base).then((src) => {
        img.src = src;
      }).catch((error) => message(error.message));
      const label = document.createElement("label");
      label.htmlFor = `gallery-alt-${photo.id}`;
      label.textContent = "Photo description";
      const alt = document.createElement("input");
      alt.id = label.htmlFor;
      alt.value = photo.alt;
      alt.maxLength = 500;
      alt.required = true;
      alt.addEventListener("input", () => {
        photo.alt = alt.value;
        img.alt = alt.value;
        edited();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove photo";
      remove.setAttribute("aria-label", `Remove photo: ${photo.alt}`);
      remove.addEventListener("click", () => {
        value.photos = value.photos.filter((p) => p.id !== photo.id);
        edited();
        render();
        $("#gallery-upload").focus();
      });
      const categoryLabel = document.createElement("label");
      categoryLabel.htmlFor = `gallery-category-${photo.id}`;
      categoryLabel.textContent = "Category";
      const categorySelect = document.createElement("select");
      categorySelect.id = categoryLabel.htmlFor;
      for (const category of [{ id: "", name: "Uncategorized" }, ...value.categories ?? []]) {
        const option = document.createElement("option");
        option.value = category.id;
        option.textContent = category.id ? galleryCategoryLabel(value.categories, category) : category.name;
        categorySelect.append(option);
      }
      categorySelect.value = photo.categoryId ?? "";
      categorySelect.addEventListener("change", () => {
        if (categorySelect.value) photo.categoryId = categorySelect.value;
        else delete photo.categoryId;
        edited();
        renderCategories();
      });
      card.append(img, label, alt, categoryLabel, categorySelect, remove);
      $("#gallery-photos").append(card);
    }
    if (!value.photos.length) $("#gallery-photos").textContent = "No photos yet. Upload photos to start your gallery.";
  }
  async function save() {
    validateGallery(value, true);
    value = await store.save(value);
    render();
    dirty = false;
    $("#gallery-state").textContent = "Saved in drafts";
    message("Gallery draft saved.");
  }
  async function show() {
    value = await store.open();
    dirty = false;
    render();
    document.querySelector("#library").hidden = true;
    document.querySelector("#workspace").hidden = true;
    section.hidden = false;
    loadCalendar().catch((error) => {
      calendarStatus.textContent = error.message;
    });
    $("#gallery-state").textContent = "Changes stay private until published";
    tabs.find((tab) => tab.getAttribute("aria-selected") === "true").focus();
  }
  launch.addEventListener("click", () => task(show));
  $("#gallery-back").addEventListener("click", () => task(async () => {
    if (dirty) await save();
    await onBack();
    document.querySelector('[data-editor-tab="news"]')?.focus();
  }));
  $("#gallery-upload").addEventListener("click", () => $("#gallery-files").click());
  function addCategory() {
    try {
      value = addGalleryCategory(value, $("#gallery-category-name").value, $("#gallery-category-parent").value);
      $("#gallery-category-name").value = "";
      edited();
      render();
      $("#gallery-category-name").focus();
    } catch (error) {
      message(error.message);
    }
  }
  $("#gallery-category-add").addEventListener("click", addCategory);
  $("#gallery-category-name").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addCategory();
    }
  });
  $("#gallery-files").addEventListener("change", () => task(async () => {
    const input = $("#gallery-files"), files = [...input.files];
    input.value = "";
    if (files.length > GALLERY_BATCH_COUNT || files.reduce((sum, file) => sum + file.size, 0) > GALLERY_BATCH_BYTES) throw new Error("Select up to 50 photos totaling 200 MB per batch.");
    const additions = [];
    for (const source of files) {
      const file = await prepareGalleryImage(source, (name) => message(`Converting ${name}\u2026`));
      additions.push(store.addFile(file));
    }
    if (!additions.length) return;
    const next = { ...value, photos: [...value.photos, ...additions] };
    validateGallery(next, true);
    value = next;
    edited();
    render();
    message("Photos added to this draft. Publish gallery when ready.");
  }));
  $("#gallery-preview").addEventListener("click", () => task(async () => {
    validateGallery(value, true);
    const dialog = document.createElement("dialog");
    dialog.className = "gallery-draft-preview";
    dialog.setAttribute("aria-label", "Private gallery draft preview");
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close preview";
    close.addEventListener("click", () => dialog.close());
    const note = document.createElement("p");
    note.textContent = "Private draft preview \u2014 visible only in this editor.";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Preview category");
    select.append(new Option("All photos", ""));
    for (const category of value.categories) select.append(new Option(galleryCategoryLabel(value.categories, category), category.id));
    const grid = document.createElement("div");
    grid.className = "gallery-editor-grid";
    async function preview() {
      const selected = select.value;
      grid.replaceChildren();
      const categoryOrder = orderedGalleryCategories(promoteGalleryUploads(value, store.value).categories).map((category) => category.id);
      const photos = [...value.photos].sort((a, b) => (a.categoryId ? categoryOrder.indexOf(a.categoryId) : categoryOrder.length) - (b.categoryId ? categoryOrder.indexOf(b.categoryId) : categoryOrder.length));
      for (const photo of photos) {
        const category = value.categories.find((item) => item.id === photo.categoryId);
        if (selected && category?.id !== selected && category?.parentId !== selected) continue;
        const figure = document.createElement("figure"), img = document.createElement("img"), caption = document.createElement("figcaption");
        img.alt = photo.alt;
        img.loading = "lazy";
        caption.textContent = photo.alt + " \xB7 " + (category ? galleryCategoryLabel(value.categories, category) : "Uncategorized");
        figure.append(img, caption);
        grid.append(figure);
        store.preview(photo, base).then((src) => {
          img.src = src;
        }).catch((error) => message(error.message));
      }
      if (!grid.childElementCount) grid.textContent = "No photos in this view yet.";
    }
    select.addEventListener("change", preview);
    dialog.append(close, note, select, grid);
    document.body.append(dialog);
    dialog.addEventListener("close", () => {
      dialog.remove();
      $("#gallery-preview").focus();
    });
    dialog.showModal();
    preview();
  }));
  $("#gallery-save").addEventListener("click", () => task(save));
  $("#gallery-publish").addEventListener("click", () => task(async () => {
    if (!confirm("Publish these gallery changes?")) return;
    if (dirty || !store.expected?.[GALLERY_DRAFT]) await save();
    value = await store.publish();
    render();
    $("#gallery-state").textContent = "Publication queued";
    message("Gallery published to GitHub. The live site will update when deployment finishes.");
  }));
  window.addEventListener("beforeunload", (event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  return { show, hide: () => {
    section.hidden = true;
  }, saveIfDirty: async () => {
    if (dirty) await save();
  } };
}

// public/meetings-model.js
var isMeetingEvent = (event) => Boolean(event?.meeting || /(?:^|\n)\s*\[meeting\]\s*(?=\n|$)/i.test(event?.description || ""));
var slidePath = /^\/(?:assets\/[A-Za-z0-9_-]+\.(?:pdf|pptx?)|uploads\/meetings\/[a-f0-9-]{36}\.(?:pdf|pptx?))$/;
function validateMeeting(meeting, draft2 = false) {
  if (!meeting || !/^[A-Za-z0-9_-]{1,80}$/.test(meeting.id) || typeof meeting.title !== "string" || !meeting.title.trim() || meeting.title.length > 250 || typeof meeting.description !== "string" || meeting.description.length > 5e3) throw new Error("Enter a title and an optional description of up to 5,000 characters.");
  const event = meeting.event;
  let url;
  try {
    url = new URL(event?.url);
  } catch {
  }
  if (!event || !isMeetingEvent(event) || !event.id || typeof event.title !== "string" || !Number.isFinite(Date.parse(event.start)) || url?.origin !== "https://calendar.google.com" || !/^\/calendar\/event\/?$/.test(url.pathname) || !/^[\w-]{1,2048}$/.test(url.searchParams.get("eid") || "")) throw new Error("Link a calendar event with the [Meeting] tag.");
  if (meeting.slides !== null) {
    const slides = meeting.slides;
    if (!slides || typeof slides.name !== "string" || !slides.name.trim() || slides.name.length > 250 || typeof slides.url !== "string" || !(slidePath.test(slides.url) || draft2 && /^data:(?:application\/pdf|application\/vnd.ms-powerpoint|application\/vnd.openxmlformats-officedocument.presentationml.presentation);base64,[A-Za-z0-9+/]+={0,2}$/.test(slides.url))) throw new Error("Upload meeting slides as a PDF, PPT or PPTX file.");
  }
  return meeting;
}
function validateMeetings(value, draft2 = false) {
  if (value?.version !== 1 || !Array.isArray(value.meetings) || value.meetings.length > 200) throw new Error("Invalid meetings catalog.");
  const ids = /* @__PURE__ */ new Set();
  for (const meeting of value.meetings) {
    validateMeeting(meeting, draft2);
    if (ids.has(meeting.id)) throw new Error("Duplicate meeting.");
    ids.add(meeting.id);
  }
  return value;
}

// editor/meetings.js
var MEETINGS_PATH = "public/meetings.json";
var MEETINGS_DRAFT = "meetings/draft.json";
var context3 = "aans:meetings:v1";
var encode3 = (value) => toBase64(new TextEncoder().encode(JSON.stringify(value)));
var types = { pdf: "application/pdf", ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
async function meetingSlides(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (!types[ext] || !file.size || file.size > 20 * 1024 * 1024 || file.name.length > 250) throw new Error("Choose a PDF, PPT or PPTX file of up to 20 MB.");
  return { name: file.name, url: `data:${types[ext]};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}` };
}
var GitHubMeetings = class {
  constructor(backend) {
    this.backend = backend;
  }
  async load() {
    const snapshot = await this.backend.snapshot();
    this.expected = Object.fromEntries([MEETINGS_PATH, MEETINGS_DRAFT].map((path) => [path, snapshot.files.get(path) || null]));
    this.live = this.expected[MEETINGS_PATH] ? validateMeetings(await this.backend.readBlob(this.expected[MEETINGS_PATH])) : { version: 1, meetings: [] };
    this.value = this.expected[MEETINGS_DRAFT] ? validateMeetings(await decrypt(await this.backend.readBlob(this.expected[MEETINGS_DRAFT]), this.backend.key, context3), true) : structuredClone(this.live);
    return this.value;
  }
  async write(value, live2, message) {
    validateMeetings(value, true);
    const encrypted = JSON.stringify(await encrypt(value, this.backend.key, context3));
    const staged = await this.backend.stagePostBlob(MEETINGS_DRAFT, encrypted);
    const changes = [staged];
    if (live2) changes.push({ path: MEETINGS_PATH, content: encode3(validateMeetings(live2)) });
    const result = await this.backend.commit(message, changes, { ...this.expected });
    for (const [path, sha] of result.files) if (path in this.expected) this.expected[path] = sha;
    this.value = value;
    if (live2) this.live = live2;
  }
  async save(meeting) {
    validateMeeting(meeting, true);
    const value = { ...this.value, meetings: [...this.value.meetings.filter((m) => m.id !== meeting.id), structuredClone(meeting)] };
    await this.write(value, null, "Save encrypted meeting draft");
  }
  async publish(id) {
    const meeting = structuredClone(this.value.meetings.find((m) => m.id === id));
    validateMeeting(meeting, true);
    let upload;
    if (meeting.slides?.url.startsWith("data:")) {
      const ext = meeting.slides.name.split(".").pop().toLowerCase();
      const path = `public/uploads/meetings/${crypto.randomUUID()}.${ext}`;
      upload = await this.backend.stagePostBlob(path, meeting.slides.url.split(",")[1]);
      meeting.slides.url = "/" + path.slice(7);
    }
    const value = { ...this.value, meetings: this.value.meetings.map((m) => m.id === id ? meeting : m) };
    const live2 = { version: 1, meetings: [...this.live.meetings.filter((m) => m.id !== id), meeting] };
    const encrypted = JSON.stringify(await encrypt(value, this.backend.key, context3));
    const staged = await this.backend.stagePostBlob(MEETINGS_DRAFT, encrypted);
    const result = await this.backend.commit("Publish meeting", [...upload ? [upload] : [], staged, { path: MEETINGS_PATH, content: encode3(validateMeetings(live2)) }], { ...this.expected });
    for (const [path, sha] of result.files) if (path in this.expected) this.expected[path] = sha;
    this.value = value;
    this.live = live2;
    return meeting;
  }
  async remove(id, permanent = false) {
    const value = permanent ? { ...this.value, meetings: this.value.meetings.filter((m) => m.id !== id) } : this.value;
    const live2 = { ...this.live, meetings: this.live.meetings.filter((m) => m.id !== id) };
    await this.write(value, live2, permanent ? "Delete meeting" : "Unpublish meeting");
  }
};
function mountMeetingsEditor({ backend, base, task, message }) {
  const store = new GitHubMeetings(backend), section = document.createElement("section");
  section.id = "meetings-workspace";
  section.hidden = true;
  section.innerHTML = `<div id="meetings-library"><div class="library-heading"><h1>Meetings</h1><p id="meetings-count"></p></div><div id="meetings-grid" class="post-grid"></div></div>
  <div id="meeting-workspace" hidden><div class="workspace-heading"><button id="meeting-back" type="button">\u2190 All meetings</button><span id="meeting-state"></span></div>
  <form id="meeting-form"><label for="meeting-title">Title</label><input id="meeting-title" maxlength="250" required>
  <label for="meeting-summary">Description (optional)</label><textarea id="meeting-summary" maxlength="5000" rows="4"></textarea>
  <label for="meeting-event-search">Linked event \xB7 [Meeting] tag required</label><input id="meeting-event-search" type="search" placeholder="Search meeting events by title or date"><p id="meeting-calendar-status" class="draft-note" role="status"></p><div id="meeting-event-results"></div><p id="meeting-selected-event"></p>
  <label for="meeting-slides-file">Meeting slides</label><input type="file" id="meeting-slides-file" accept=".pdf,.ppt,.pptx"><p class="draft-note">PDF or PowerPoint, up to 20 MB.</p><div id="meeting-slides-current"></div>
  <div class="post-actions"><button id="meeting-save" type="submit">Save draft</button><button id="meeting-publish" type="button" class="primary">Publish meeting</button><button id="meeting-unpublish" type="button">Unpublish</button><button id="meeting-delete" type="button" class="danger">Delete</button></div><p class="draft-note">Drafts stay private until published. Published past meetings appear on Events after deployment finishes.</p></form></div>`;
  document.querySelector("#message").before(section);
  const $ = (s) => section.querySelector(s);
  let current = null, dirty = false, events = [], subscription;
  function edited() {
    dirty = true;
    $("#meeting-state").textContent = "Unsaved changes";
  }
  function renderSlides() {
    const holder = $("#meeting-slides-current");
    holder.replaceChildren();
    if (!current.slides) return;
    const link = document.createElement("a");
    link.textContent = current.slides.name;
    link.href = current.slides.url.startsWith("/") ? new URL(current.slides.url.slice(1), base).href : current.slides.url;
    link.target = "_blank";
    link.rel = "noopener";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove slides";
    remove.onclick = () => {
      current.slides = null;
      edited();
      renderSlides();
    };
    holder.append(link, remove);
  }
  function renderEvents() {
    const query = $("#meeting-event-search").value.toLowerCase();
    $("#meeting-event-results").replaceChildren();
    for (const event of events.filter((e) => (e.title + " " + e.start).toLowerCase().includes(query))) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = event.title + " \xB7 " + window.artsCalendarFeed.when(event);
      button.onclick = () => {
        current.event = structuredClone(event);
        edited();
        renderSelected();
      };
      $("#meeting-event-results").append(button);
    }
    if (!$("#meeting-event-results").children.length) $("#meeting-event-results").textContent = "No matching meeting events. Add [Meeting] on its own line in the calendar event description.";
  }
  function renderSelected() {
    $("#meeting-selected-event").textContent = current.event ? "Linked: " + current.event.title + " \xB7 " + (window.artsCalendarFeed?.when(current.event) || current.event.start.slice(0, 10)) : "Select a meeting event.";
  }
  async function loadCalendar() {
    if (subscription) {
      subscription.refresh();
      return;
    }
    $("#meeting-calendar-status").textContent = "Loading meeting events\u2026";
    if (!window.artsCalendarFeed) await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL("calendar-feed.js", base).href;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Unable to load calendar events."));
      document.head.append(script);
    });
    subscription = window.artsCalendarFeed.subscribe((data, saved) => {
      events = data.events.filter(isMeetingEvent).sort((a, b) => b.start.localeCompare(a.start));
      $("#meeting-calendar-status").textContent = saved ? "Showing saved calendar events." : "Choose an event with the [Meeting] tag.";
      if (current) renderEvents();
    }, (_, hasData) => {
      $("#meeting-calendar-status").textContent = hasData ? "Live updates are delayed." : "Calendar unavailable. Saved event links are preserved; try reopening Meetings.";
    });
  }
  function library() {
    current = null;
    dirty = false;
    $("#meetings-library").hidden = false;
    $("#meeting-workspace").hidden = true;
    const grid = $("#meetings-grid");
    grid.replaceChildren();
    const add = document.createElement("button");
    add.className = "post-card new-post";
    add.textContent = "+ New meeting";
    add.onclick = () => task(() => open());
    grid.append(add);
    const meetings = [...store.value.meetings].sort((a, b) => b.event.start.localeCompare(a.event.start));
    $("#meetings-count").textContent = `${meetings.length} meeting${meetings.length === 1 ? "" : "s"}`;
    for (const meeting of meetings) {
      const button = document.createElement("button");
      button.className = "post-card";
      const live2 = store.live.meetings.find((m) => m.id === meeting.id), badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = live2 ? JSON.stringify(live2) === JSON.stringify(meeting) ? "Published" : "Published \xB7 Draft changes" : "Draft";
      const title = document.createElement("h2");
      title.textContent = meeting.title;
      const date = document.createElement("p");
      date.textContent = meeting.event.start.slice(0, 10);
      button.append(badge, title, date);
      button.onclick = () => task(() => open(meeting));
      grid.append(button);
    }
  }
  function open(meeting) {
    current = structuredClone(meeting || { id: crypto.randomUUID(), title: "", description: "", event: null, slides: null });
    dirty = false;
    $("#meetings-library").hidden = true;
    $("#meeting-workspace").hidden = false;
    $("#meeting-title").value = current.title;
    $("#meeting-summary").value = current.description;
    $("#meeting-event-search").value = "";
    $("#meeting-slides-file").value = "";
    $("#meeting-state").textContent = store.live.meetings.some((m) => m.id === current.id) ? "Published version stays live" : "Unpublished draft";
    $("#meeting-unpublish").hidden = !store.live.meetings.some((m) => m.id === current.id);
    $("#meeting-delete").hidden = !meeting;
    renderSlides();
    renderSelected();
    renderEvents();
    $("#meeting-title").focus();
  }
  async function save() {
    current.title = $("#meeting-title").value.trim();
    current.description = $("#meeting-summary").value.trim();
    await store.save(current);
    dirty = false;
    $("#meeting-state").textContent = "Saved in drafts";
    $("#meeting-delete").hidden = false;
    message("Meeting draft saved.");
  }
  $("#meeting-title").oninput = edited;
  $("#meeting-summary").oninput = edited;
  $("#meeting-event-search").oninput = renderEvents;
  $("#meeting-slides-file").onchange = () => task(async () => {
    const file = $("#meeting-slides-file").files[0];
    $("#meeting-slides-file").value = "";
    if (file) {
      current.slides = await meetingSlides(file);
      edited();
      renderSlides();
      message("Slides attached. Save draft or publish to keep them.");
    }
  });
  $("#meeting-form").onsubmit = (event) => {
    event.preventDefault();
    task(save);
  };
  $("#meeting-back").onclick = () => task(async () => {
    if (dirty) await save();
    library();
  });
  $("#meeting-publish").onclick = () => task(async () => {
    if (!confirm("Publish this meeting?")) return;
    await save();
    current = await store.publish(current.id);
    renderSlides();
    $("#meeting-state").textContent = "Publication queued";
    $("#meeting-unpublish").hidden = false;
    message("Meeting published. Events will update when deployment finishes.");
  });
  $("#meeting-unpublish").onclick = () => task(async () => {
    if (!confirm("Unpublish this meeting? A private draft will remain.")) return;
    if (dirty) await save();
    await store.remove(current.id);
    $("#meeting-unpublish").hidden = true;
    $("#meeting-state").textContent = "Unpublished draft";
    message("Meeting unpublished. Events will update when deployment finishes.");
  });
  $("#meeting-delete").onclick = () => task(async () => {
    if (!confirm("Delete this meeting and its draft permanently?")) return;
    await store.remove(current.id, true);
    library();
    message("Meeting deleted. Events will update when deployment finishes.");
  });
  window.addEventListener("beforeunload", (event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  return { hide() {
    section.hidden = true;
  }, async show() {
    await store.load();
    library();
    section.hidden = false;
    await loadCalendar();
  }, async saveIfDirty() {
    if (dirty) await save();
  } };
}

// editor/content.js
var FILE_ICON = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M8 13h8M8 17h6"/></svg>';
var TRASH_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></svg>';
var fileURL = (value) => /^(?:data:(?:image\/|application\/|text\/)|.*\/uploads\/)/i.test(value || "");
var attachmentTypes = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", txt: "text/plain", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
function attachmentType(file) {
  if (!file || file.size > POST_FILE_BYTES) throw new Error("Choose an image, PDF, text or Word file of 20 MB or less.");
  if (!file.size) throw new Error("This file is empty. Choose a file with contents.");
  const supplied = (file.type || "").toLowerCase().split(";")[0].trim();
  const type = Object.values(attachmentTypes).includes(supplied) ? supplied : ["", "application/octet-stream", "application/x-pdf"].includes(supplied) ? attachmentTypes[file.name?.split(".").pop().toLowerCase()] : null;
  if (!type) throw new Error("Choose a PNG, JPEG, GIF, WebP, PDF, text or Word (.docx) file.");
  return type;
}
function attachmentLink(doc, url, name) {
  const link = doc.createElement("a");
  link.className = "post-attachment";
  link.setAttribute("href", url);
  link.textContent = name;
  return link;
}
function serializeAttachments(root) {
  for (const wrapper of root.querySelectorAll(".editor-attachment")) {
    const link = wrapper.querySelector("a[href]");
    if (!link) {
      wrapper.remove();
      continue;
    }
    wrapper.replaceWith(attachmentLink(root.ownerDocument, link.getAttribute("href"), wrapper.querySelector(".attachment-name")?.textContent || link.textContent));
  }
}
function hydrateAttachments(root) {
  const doc = root.ownerDocument;
  for (const image of root.querySelectorAll("img[src]")) {
    if (!fileURL(image.getAttribute("src"))) continue;
    image.replaceWith(attachmentLink(doc, image.getAttribute("src"), image.getAttribute("alt") || "Image attachment"));
  }
  for (const link of root.querySelectorAll("a[href]")) {
    if (link.closest(".editor-attachment") || !link.classList.contains("post-attachment") && !fileURL(link.getAttribute("href")) && !/\.(?:pdf|docx?|txt)(?:[?#]|$)/i.test(link.getAttribute("href"))) continue;
    const name = link.textContent || "Attachment", url = link.getAttribute("href");
    for (const frame of root.querySelectorAll("iframe[src]")) if (frame.getAttribute("src") === url) frame.remove();
    link.className = "post-attachment";
    link.replaceChildren();
    const icon = doc.createElement("span");
    icon.className = "attachment-icon";
    icon.innerHTML = FILE_ICON;
    icon.setAttribute("aria-hidden", "true");
    const label = doc.createElement("span");
    label.className = "attachment-name";
    label.textContent = name;
    link.append(icon, label);
    link.setAttribute("download", name);
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    const wrapper = doc.createElement("span");
    wrapper.className = "editor-attachment";
    wrapper.setAttribute("contenteditable", "false");
    const remove = doc.createElement("button");
    remove.type = "button";
    remove.className = "remove-attachment";
    remove.setAttribute("aria-label", `Remove ${name}`);
    remove.title = `Remove ${name}`;
    remove.innerHTML = TRASH_ICON;
    link.replaceWith(wrapper);
    wrapper.append(link, remove);
  }
}
function normalizeLinkURL(value) {
  let url = value.trim();
  if (!url || /[\u0000-\u001f\u007f]/.test(url) || url.startsWith("//") || url.includes("\\")) throw new Error("Enter a website address, email address, or a site path such as /calendar/.");
  if (url.startsWith("#") || url.startsWith("/")) return url;
  if (/^[^\s@:/?#]+@[^\s@:/?#]+\.[^\s@:/?#]+$/.test(url)) url = "mailto:" + url;
  else if (!/^[a-z][a-z\d+.-]*:/i.test(url)) url = "https://" + url;
  const parsed = new URL(url);
  if (!["https:", "http:", "mailto:", "tel:"].includes(parsed.protocol) || ["http:", "https:"].includes(parsed.protocol) && (!parsed.hostname || parsed.username || parsed.password)) throw new Error("Use an https, http, email, phone, or internal link.");
  return parsed.href;
}

// editor/app.js
async function startEditor({ key, base, session }) {
  const clean = (body) => {
    const source = new DOMParser().parseFromString(body, "text/html");
    serializeAttachments(source.body);
    const value = purify_default.sanitize(source.body.innerHTML, { ALLOWED_TAGS: ["p", "div", "br", "b", "strong", "i", "em", "u", "h2", "h3", "h4", "ul", "ol", "li", "blockquote", "a", "img", "hr", "pre", "code", "table", "thead", "tbody", "tr", "th", "td", "iframe"], ALLOWED_ATTR: ["href", "src", "alt", "title", "loading", "class"], ALLOW_DATA_ATTR: false, ADD_DATA_URI_TAGS: ["a"], ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|\/(?!\/)|#|data:(?:image\/(?:png|jpeg|gif|webp)|application\/pdf|text\/plain|application\/vnd.openxmlformats-officedocument.wordprocessingml.document);base64,)/i });
    const doc = new DOMParser().parseFromString(value, "text/html");
    for (const frame of doc.querySelectorAll("iframe")) if (!/^\/(?:assets|uploads)\/[^?#]+\.pdf$/i.test(frame.getAttribute("src") || "")) frame.remove();
    for (const element of doc.querySelectorAll("[src],[href]")) for (const attr of ["src", "href"]) {
      let url = element.getAttribute(attr);
      if (url?.startsWith(base.href)) {
        url = "/" + url.slice(base.href.length);
        element.setAttribute(attr, url);
      }
      if (url && base.pathname !== "/" && url.startsWith(base.pathname)) element.setAttribute(attr, "/" + url.slice(base.pathname.length));
    }
    return doc.body.innerHTML;
  };
  const displayBody = (body) => {
    const doc = new DOMParser().parseFromString(clean(body), "text/html");
    for (const element of doc.querySelectorAll("[src],[href]")) for (const attr of ["src", "href"]) {
      const url = element.getAttribute(attr);
      if (url?.startsWith("/") && !url.startsWith("//")) element.setAttribute(attr, new URL(url.slice(1), base).href);
    }
    return doc.body.innerHTML;
  };
  const response = await fetch(new URL("editor/posts.json", base), { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to load posts.");
  const backend = new GitHubPosts({ key, seed: await response.json(), clean });
  await backend.connect(session);
  const $ = (selector) => document.querySelector(selector);
  const fileStatus = document.createElement("p");
  fileStatus.id = "file-status";
  fileStatus.setAttribute("role", "status");
  fileStatus.hidden = true;
  $("#attachments").before(fileStatus);
  $("#file").accept += " ,.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.docx";
  const showFileStatus = (text2) => {
    fileStatus.textContent = text2;
    fileStatus.hidden = !text2;
  };
  let current = null, revision = null, published = false, dirty = false, busy = false, savedRange = null;
  let gallery = null, meetings = null, cards = null;
  let activeTab = "news";
  function selectEditorTab(name) {
    activeTab = name;
    document.querySelectorAll("[data-editor-tab]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.editorTab === name)));
  }
  const retryDeployment = document.createElement("button");
  retryDeployment.type = "button";
  retryDeployment.id = "retry-deployment";
  retryDeployment.textContent = "Retry site deployment";
  retryDeployment.hidden = true;
  $("#message").after(retryDeployment);
  const message = (text2) => {
    $("#message").textContent = text2;
  };
  async function api(path, body) {
    if (path === "posts") return { posts: backend.list() };
    if (path.startsWith("post/")) {
      const data = backend.open(path.slice(5));
      return { ...data, post: { ...data.post, body: displayBody(data.post.body) } };
    }
    if (path === "save") return backend.save({ ...body, body: clean(body.body) });
    if (["publish", "unpublish", "delete"].includes(path)) return backend.mutate(path, body.id, body.revision);
    if (path === "upload") {
      const file = body.get("file");
      const type = attachmentType(file);
      return { url: `data:${type};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`, name: file.name, type };
    }
    throw new Error("Unknown editor action.");
  }
  function edited() {
    dirty = true;
    $("#post-state").textContent = "Unsaved changes";
  }
  function setBusy(value) {
    busy = value;
    document.querySelectorAll("#post-form button,#back,#logout,#manage-gallery,#gallery-workspace button,#gallery-workspace input,#gallery-workspace select,#editor-tabs button,#cards-workspace :is(button,input,textarea),#meetings-workspace button,#meetings-workspace input,#meetings-workspace textarea").forEach((b) => b.disabled = value || b.dataset.locked === "true");
    $("#unpublish").hidden = !published;
    $("#delete").hidden = !current;
  }
  async function task(callback) {
    if (busy) return;
    retryDeployment.disabled = true;
    setBusy(true);
    message("");
    try {
      await callback();
    } catch (error) {
      message(error.message);
    } finally {
      if (backend.deploymentWarning) {
        message(backend.deploymentWarning);
        retryDeployment.hidden = false;
        backend.deploymentWarning = null;
      }
      retryDeployment.disabled = false;
      setBusy(false);
    }
  }
  retryDeployment.addEventListener("click", () => task(async () => {
    const { deployment } = await backend.request("/deploy", {});
    if (deployment.status === "requested") {
      retryDeployment.hidden = true;
      message("Site redeployment started.");
    } else message("Changes remain saved. " + deployment.error);
  }));
  async function library() {
    cards?.hide();
    gallery?.hide();
    meetings?.hide();
    selectEditorTab("news");
    const { posts } = await api("posts");
    $("#grid").replaceChildren();
    const add = document.createElement("button");
    add.className = "post-card new-post";
    add.innerHTML = '<span class="plus" aria-hidden="true">+</span><span>New post</span>';
    add.addEventListener("click", () => task(() => openPost()));
    $("#grid").append(add);
    for (const post of posts) {
      const card = document.createElement("button");
      card.className = "post-card";
      const badge = document.createElement("span");
      badge.className = `badge${post.hasDraft ? " draft" : ""}`;
      badge.textContent = post.published ? post.hasDraft ? "Published \xB7 Draft changes" : "Published" : "Draft";
      const title = document.createElement("h2");
      title.textContent = post.title;
      const date = document.createElement("p");
      date.textContent = new Date(post.updatedAt).toLocaleDateString(void 0, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
      card.append(badge, title, date);
      card.addEventListener("click", () => task(() => openPost(post.id)));
      $("#grid").append(card);
    }
    $("#count").textContent = `${posts.length} post${posts.length === 1 ? "" : "s"}`;
    $("#library").hidden = false;
    $("#workspace").hidden = true;
  }
  function updateAttachmentList() {
    $("#attachments").hidden = !$("#attachments").children.length;
  }
  function renderBody(body) {
    showFileStatus("");
    $("#contents").innerHTML = displayBody(body);
    hydrateAttachments($("#contents"));
    $("#attachments").replaceChildren(...$("#contents").querySelectorAll(".editor-attachment"));
    for (const paragraph of $("#contents").querySelectorAll("p")) if (!paragraph.textContent.trim() && !paragraph.querySelector("img,iframe,hr")) paragraph.remove();
    updateAttachmentList();
  }
  function postBody() {
    const holder = document.createElement("div");
    holder.innerHTML = $("#contents").innerHTML;
    for (const attachment of $("#attachments").children) {
      const paragraph = document.createElement("p");
      paragraph.append(attachment.cloneNode(true));
      holder.append(paragraph);
    }
    return holder.innerHTML;
  }
  async function openPost(id) {
    let post = { title: "", body: "" };
    current = null;
    revision = null;
    published = false;
    if (id) {
      const data = await api(`post/${id}`);
      post = data.post;
      revision = data.revision;
      published = data.published;
      current = post.id;
    }
    $("#title").value = post.title;
    renderBody(post.body);
    dirty = false;
    savedRange = null;
    $("#post-state").textContent = published ? "Published version stays live" : "Unpublished draft";
    $("#library").hidden = true;
    $("#workspace").hidden = false;
    setBusy(busy);
    message("");
    $("#title").focus();
  }
  async function save() {
    if (!$("#title").reportValidity()) throw new Error("Enter a post title.");
    const data = await api("save", { id: current, revision, title: $("#title").value, body: postBody() });
    current = data.draft.id;
    revision = data.revision;
    dirty = false;
    $("#post-state").textContent = "Saved in drafts";
    message("Draft saved.");
  }
  $("#post-form").addEventListener("submit", (event) => {
    event.preventDefault();
    task(save);
  });
  $("#title").addEventListener("input", edited);
  $("#contents").addEventListener("input", edited);
  $("#back").addEventListener("click", () => task(async () => {
    if (dirty) {
      await save();
    }
    await library();
    $("#grid button").focus();
  }));
  $("#publish").addEventListener("click", () => task(async () => {
    if (!confirm(published ? "Publish these changes to the live post?" : "Publish this post?")) return;
    if (dirty || !revision) await save();
    const result = await api("publish", { id: current, revision });
    revision = result.revision;
    published = true;
    renderBody(backend.open(current).post.body);
    $("#post-state").textContent = "Publication queued";
    message("Published to GitHub. The live site will update when deployment finishes.");
  }));
  $("#unpublish").addEventListener("click", () => task(async () => {
    if (!confirm("Unpublish this post? A private draft will remain.")) return;
    if (dirty) await save();
    await api("unpublish", { id: current });
    published = false;
    const data = await api(`post/${current}`);
    revision = data.revision;
    $("#post-state").textContent = "Unpublished draft";
    message("Unpublished in GitHub. The live site will update when deployment finishes.");
  }));
  $("#delete").addEventListener("click", () => task(async () => {
    if (!confirm("Delete this post and its draft permanently?")) return;
    await api("delete", { id: current });
    dirty = false;
    current = null;
    await library();
    message("Post deleted.");
  }));
  $("#logout").addEventListener("click", () => task(async () => {
    if (dirty) await save();
    await gallery.saveIfDirty();
    await meetings.saveIfDirty();
    await cards.saveIfDirty();
    location.reload();
  }));
  window.addEventListener("beforeunload", (event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  document.addEventListener("selectionchange", () => {
    const selection = getSelection();
    if (selection.rangeCount && $("#contents").contains(selection.anchorNode)) savedRange = selection.getRangeAt(0).cloneRange();
    if (document.activeElement === $("#contents")) for (const cmd of ["bold", "italic", "underline"]) document.querySelector(`[data-command="${cmd}"]`).setAttribute("aria-pressed", String(document.queryCommandState(cmd)));
  });
  function restoreSelection() {
    $("#contents").focus();
    const selection = getSelection();
    selection.removeAllRanges();
    if (savedRange && $("#contents").contains(savedRange.commonAncestorContainer)) selection.addRange(savedRange);
    else {
      const range = document.createRange();
      range.selectNodeContents($("#contents"));
      range.collapse(false);
      selection.addRange(range);
    }
  }
  for (const button of document.querySelectorAll("[data-command]")) {
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      restoreSelection();
      document.execCommand(button.dataset.command, false, button.dataset.value || null);
      edited();
    });
  }
  $("#contents").addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openLinkDialog();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && ["b", "i", "u"].includes(event.key.toLowerCase())) {
      event.preventDefault();
      document.execCommand({ b: "bold", i: "italic", u: "underline" }[event.key.toLowerCase()]);
      edited();
    }
  });
  $("#contents").addEventListener("paste", (event) => {
    event.preventDefault();
    document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
    edited();
  });
  let linkRange = null, activeLink = null;
  function openLinkDialog(anchor = null) {
    if (busy) return;
    restoreSelection();
    const selection = getSelection();
    linkRange = selection.getRangeAt(0).cloneRange();
    if (linkRange.cloneContents().querySelector(".editor-attachment")) {
      message("Select text outside an attachment to add a link.");
      return;
    }
    const node = selection.anchorNode?.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode?.parentElement;
    activeLink = anchor || node?.closest("a");
    if (activeLink && (!$("#contents").contains(activeLink) || activeLink.closest(".editor-attachment"))) activeLink = null;
    if (activeLink) {
      linkRange.selectNodeContents(activeLink);
    }
    $("#link-text").value = activeLink?.textContent || selection.toString();
    $("#link-url").value = activeLink?.getAttribute("href") || "";
    $("#remove-link").hidden = !activeLink;
    $("#link-error").textContent = "";
    $("#link-dialog").showModal();
    $("#link-url").focus();
    $("#link-url").select();
  }
  function restoreLinkRange() {
    if (!linkRange || !$("#contents").contains(linkRange.commonAncestorContainer)) return;
    $("#contents").focus();
    const selection = getSelection();
    selection.removeAllRanges();
    if (linkRange && $("#contents").contains(linkRange.commonAncestorContainer)) selection.addRange(linkRange);
  }
  $("#insert-link").addEventListener("mousedown", (event) => event.preventDefault());
  $("#insert-link").addEventListener("click", () => openLinkDialog());
  $("#cancel-link").addEventListener("click", () => $("#link-dialog").close());
  $("#link-dialog").addEventListener("close", restoreLinkRange);
  $("#link-form").addEventListener("submit", (event) => {
    event.preventDefault();
    let url;
    try {
      url = normalizeLinkURL($("#link-url").value);
    } catch (error) {
      $("#link-error").textContent = error.message;
      $("#link-url").focus();
      return;
    }
    const text2 = $("#link-text").value.trim() || linkRange?.toString() || url;
    const selectedText = linkRange?.toString(), fragment = document.createElement("div");
    if (linkRange) fragment.append(linkRange.cloneContents());
    for (const nested of fragment.querySelectorAll("a")) nested.replaceWith(...nested.childNodes);
    $("#link-dialog").close();
    restoreLinkRange();
    if (activeLink && $("#contents").contains(activeLink)) {
      activeLink.setAttribute("href", url);
      if (activeLink.textContent !== text2) activeLink.textContent = text2;
      const range = document.createRange();
      range.selectNodeContents(activeLink);
      range.collapse(false);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      const anchor = document.createElement("a");
      anchor.href = url;
      if (selectedText && text2 === selectedText) anchor.append(...fragment.childNodes);
      else anchor.textContent = text2;
      document.execCommand("insertHTML", false, anchor.outerHTML);
    }
    linkRange = null;
    activeLink = null;
    edited();
  });
  $("#remove-link").addEventListener("click", () => {
    if (!activeLink) return;
    const anchor = activeLink;
    $("#link-dialog").close();
    restoreLinkRange();
    const range = document.createRange();
    range.selectNodeContents(anchor);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("unlink");
    if (anchor.isConnected) anchor.replaceWith(...anchor.childNodes);
    linkRange = null;
    activeLink = null;
    edited();
  });
  $("#attachments").addEventListener("click", (event) => {
    const remove = event.target.closest(".remove-attachment");
    if (!remove || busy) return;
    event.preventDefault();
    const wrapper = remove.closest(".editor-attachment"), name = wrapper.querySelector(".attachment-name").textContent;
    wrapper.remove();
    updateAttachmentList();
    edited();
    message(`Removed ${name} from this draft.`);
  });
  $("#contents").addEventListener("click", (event) => {
    const anchor = event.target.closest("a");
    if (anchor) {
      event.preventDefault();
      openLinkDialog(anchor);
    }
  });
  $("#insert-file").addEventListener("mousedown", (event) => event.preventDefault());
  $("#insert-file").addEventListener("click", () => $("#file").click());
  $("#file").addEventListener("change", () => task(async () => {
    const file = $("#file").files[0];
    $("#file").value = "";
    if (!file) return;
    showFileStatus(`Attaching ${file.name}\u2026`);
    try {
      const form = new FormData();
      form.append("file", file);
      const attachment = await api("upload", form);
      const element = attachmentLink(document, attachment.url, attachment.name);
      $("#attachments").append(element);
      hydrateAttachments($("#attachments"));
      updateAttachmentList();
      edited();
      showFileStatus(`Attached ${file.name}. Save draft or Publish to keep it.`);
    } catch (error) {
      showFileStatus(error.message);
      fileStatus.scrollIntoView({ block: "nearest" });
      throw error;
    }
  }));
  gallery = mountGalleryEditor({ backend, base, task, message, onBack: library });
  cards = mountCardsEditor({ backend, base, task, message });
  meetings = mountMeetingsEditor({ backend, base, task, message });
  const tabs = document.createElement("nav");
  tabs.id = "editor-tabs";
  tabs.setAttribute("aria-label", "Editor sections");
  for (const [name, label] of [["news", "News"], ["gallery", "Gallery"], ["meetings", "Meetings"], ["cards", "Cards"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.editorTab = name;
    button.textContent = label;
    button.addEventListener("click", () => {
      if (name === activeTab) return;
      task(async () => {
        if (dirty) await save();
        await gallery.saveIfDirty();
        await meetings.saveIfDirty();
        await cards.saveIfDirty();
        if (name === "news") await library();
        else {
          const sections = { gallery, meetings, cards };
          await sections[name].show();
          for (const [tab, section] of Object.entries(sections)) if (tab !== name) section.hide();
          $("#library").hidden = true;
          $("#workspace").hidden = true;
        }
        selectEditorTab(name);
      });
    });
    tabs.append(button);
  }
  $("main").prepend(tabs);
  $("#manage-gallery").hidden = true;
  $("#manage-gallery").id = "legacy-gallery-launch";
  tabs.querySelector('[data-editor-tab="gallery"]').id = "manage-gallery";
  await library();
}
export {
  startEditor
};
/*! Bundled license information:

dompurify/dist/purify.es.mjs:
  (*! @license DOMPurify 3.5.1 | (c) Cure53 and other contributors | Released under the Apache license 2.0 and Mozilla Public License 2.0 | github.com/cure53/DOMPurify/blob/3.5.1/LICENSE *)
  (*! regenerator-runtime -- Copyright (c) 2014-present, Facebook, Inc. -- license (MIT): https://github.com/babel/babel/blob/main/packages/babel-helpers/LICENSE *)
*/
