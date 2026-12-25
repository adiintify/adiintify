(() => {
  "use strict";

  const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const LOWER = "abcdefghijklmnopqrstuvwxyz";
  const DIGITS = "0123456789";
  const SYMBOLS = "!@#$%^&*()_+~`|}{[]\\:;?><,./-=";
  const SIMILAR = "il1Lo0O";
  const AMBIGUOUS = "{}[]/\\'\"`~,;:.<>";

  // Compact curated word list (256 common, unambiguous lowercase words => 8 bits/word).
  const WORD_LIST = [
    "anchor", "amber", "anvil", "apple", "apron", "archer", "arctic", "arena",
    "arrow", "aspen", "atlas", "autumn", "badge", "bamboo", "banjo", "barrel",
    "beacon", "beetle", "bench", "berry", "birch", "bison", "blade", "blizzard",
    "blossom", "boulder", "branch", "breeze", "brick", "bridge", "brook", "brush",
    "bucket", "cactus", "canyon", "carbon", "carpet", "castle", "cedar", "cellar",
    "chalk", "charm", "cherry", "chess", "chime", "cipher", "circle", "citrus",
    "cliff", "cloak", "clock", "cloud", "clover", "cobalt", "comet", "compass",
    "copper", "coral", "corner", "cotton", "crater", "creek", "crest", "cricket",
    "crown", "crystal", "cupboard", "dagger", "daisy", "dawn", "delta", "desert",
    "diamond", "dolphin", "dragon", "drift", "dune", "eagle", "ember", "emerald",
    "engine", "falcon", "fennel", "fern", "fiddle", "filter", "fjord", "flame",
    "flint", "flower", "forest", "forge", "fossil", "fountain", "frost", "galaxy",
    "garden", "garnet", "geyser", "glacier", "globe", "granite", "grape", "gravel",
    "griffin", "grove", "guitar", "harbor", "harvest", "haven", "hawk", "hazel",
    "helmet", "heron", "horizon", "icicle", "igloo", "indigo", "island", "ivory",
    "jacket", "jaguar", "jasper", "jigsaw", "juniper", "kayak", "kernel", "kettle",
    "kitten", "knoll", "ladder", "lagoon", "lantern", "larch", "laurel", "lemon",
    "leopard", "lichen", "lilac", "linden", "lizard", "lobster", "locket", "lotus",
    "magnet", "magpie", "mango", "maple", "marble", "meadow", "melon", "meteor",
    "mirror", "monarch", "moss", "moth", "nebula", "nectar", "needle", "nickel",
    "nutmeg", "oasis", "ocean", "olive", "onion", "onyx", "opal", "orbit",
    "orchid", "osprey", "otter", "owl", "oyster", "paddle", "panther", "paper",
    "parrot", "pebble", "pelican", "pencil", "pepper", "petal", "pewter", "phoenix",
    "pigeon", "pillow", "pine", "planet", "plover", "plum", "pocket", "poplar",
    "portal", "prism", "puffin", "pumpkin", "python", "quartz", "quiver", "rabbit",
    "radar", "radish", "raven", "reef", "ribbon", "ridge", "ripple", "river",
    "robin", "rocket", "saddle", "saffron", "salmon", "sandal", "saturn", "scarf",
    "scroll", "shadow", "shell", "shield", "silver", "slate", "sparrow", "sphere",
    "spider", "spiral", "spruce", "squid", "star", "stone", "stream", "summit",
    "sunset", "swift", "tablet", "tangerine", "temple", "thistle", "thrush", "thunder",
    "ticket", "timber", "topaz", "torch", "toucan", "tunnel", "turtle", "valley",
    "velvet", "vertex", "violet", "walnut", "willow", "window", "winter", "zephyr",
  ];

  const defaults = {
    mode: "password",
    length: 20,
    includeUppercase: true,
    includeLowercase: true,
    includeNumbers: true,
    includeSymbols: true,
    includeSpaces: false,
    customSet: "",
    requireEachType: true,
    excludeSimilar: false,
    excludeAmbiguous: false,
    noRepeat: false,
    wordCount: 5,
    separator: "-",
    capitalizeWords: true,
    includeNumberWord: false,
  };

  let currentMode = defaults.mode;
  let savedToggleStates = null;

  // DOM references
  const passwordDisplay = document.getElementById("passwordDisplay");
  const copyBtn = document.getElementById("copyBtn");
  const regenBtn = document.getElementById("regenBtn");
  const resetBtn = document.getElementById("resetBtn");
  const form = document.getElementById("passwordGeneratorForm");

  const modePasswordBtn = document.getElementById("modePasswordBtn");
  const modePassphraseBtn = document.getElementById("modePassphraseBtn");
  const passwordOptions = document.getElementById("passwordOptions");
  const passphraseOptions = document.getElementById("passphraseOptions");

  const lengthSlider = document.getElementById("lengthSlider");
  const lengthValue = document.getElementById("lengthValue");
  const includeUppercase = document.getElementById("includeUppercase");
  const includeLowercase = document.getElementById("includeLowercase");
  const includeNumbers = document.getElementById("includeNumbers");
  const includeSymbols = document.getElementById("includeSymbols");
  const includeSpaces = document.getElementById("includeSpaces");
  const customCharacterSet = document.getElementById("customCharacterSet");

  const requireEachType = document.getElementById("requireEachType");
  const excludeSimilarCharacters = document.getElementById("excludeSimilarCharacters");
  const excludeAmbiguousCharacters = document.getElementById("excludeAmbiguousCharacters");
  const noRepeatCharacters = document.getElementById("noRepeatCharacters");

  const wordCountSlider = document.getElementById("wordCountSlider");
  const wordCountValue = document.getElementById("wordCountValue");
  const separatorSelect = document.getElementById("separatorSelect");
  const capitalizeWords = document.getElementById("capitalizeWords");
  const includeNumberWord = document.getElementById("includeNumberWord");

  const strengthFill = document.getElementById("strengthFill");
  const strengthLabel = document.getElementById("strengthLabel");
  const entropyValue = document.getElementById("entropyValue");
  const statusNotice = document.getElementById("statusNotice");

  const standardToggleEls = [
    includeUppercase,
    includeLowercase,
    includeNumbers,
    includeSymbols,
    includeSpaces,
    requireEachType,
  ];

  // CSPRNG uniform integer in [0, max) using rejection sampling (no modulo bias).
  function getSecureRandomInt(max) {
    if (!Number.isInteger(max) || max <= 0) {
      throw new Error("max must be a positive integer");
    }
    const cryptoObj = window.crypto || window.msCrypto;
    if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
      throw new Error("Web Crypto API is unavailable in this browser.");
    }
    const range = 0x100000000;
    const limit = range - (range % max);
    const buffer = new Uint32Array(1);
    let value;
    do {
      cryptoObj.getRandomValues(buffer);
      value = buffer[0];
    } while (value >= limit);
    return value % max;
  }

  function shuffleSecure(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = getSecureRandomInt(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function uniqueChars(str) {
    return Array.from(new Set(Array.from(str))).join("");
  }

  function filterChars(str) {
    let chars = Array.from(str);
    if (excludeSimilarCharacters.checked) {
      chars = chars.filter((c) => !SIMILAR.includes(c));
    }
    if (excludeAmbiguousCharacters.checked) {
      chars = chars.filter((c) => !AMBIGUOUS.includes(c));
    }
    return uniqueChars(chars.join(""));
  }

  function permEntropyBits(poolSize, length) {
    if (poolSize <= 1 || length <= 0) return 0;
    let bits = 0;
    for (let i = 0; i < length; i++) {
      bits += Math.log2(poolSize - i);
    }
    return bits;
  }

  function updateStrengthMeter(bits) {
    const rounded = Math.round(bits);
    entropyValue.textContent = `${rounded} bits`;

    strengthFill.className = "strength-fill";
    if (bits < 40) {
      strengthFill.classList.add("strength-weak");
      strengthLabel.textContent = "Weak";
    } else if (bits < 60) {
      strengthFill.classList.add("strength-fair");
      strengthLabel.textContent = "Fair";
    } else if (bits < 80) {
      strengthFill.classList.add("strength-good");
      strengthLabel.textContent = "Strong";
    } else {
      strengthFill.classList.add("strength-strong");
      strengthLabel.textContent = "Very strong";
    }
  }

  function setNotice(text) {
    statusNotice.textContent = text;
  }

  function setMode(mode) {
    currentMode = mode;
    const isPassword = mode === "password";
    modePasswordBtn.classList.toggle("active", isPassword);
    modePasswordBtn.setAttribute("aria-selected", String(isPassword));
    modePassphraseBtn.classList.toggle("active", !isPassword);
    modePassphraseBtn.setAttribute("aria-selected", String(!isPassword));

    passwordOptions.classList.toggle("hidden", !isPassword);
    passphraseOptions.classList.toggle("hidden", isPassword);
    generate();
  }

  function generatePassword() {
    const length = parseInt(lengthSlider.value, 10);
    const customVal = customCharacterSet.value;
    const notices = [];

    let selectedSets = [];
    let pool = "";

    if (customVal.length > 0) {
      pool = filterChars(customVal);
      if (pool.length === 0) {
        notices.push("Custom set became empty after exclusions; falling back to lowercase.");
        pool = filterChars(LOWER) || LOWER;
      }
    } else {
      if (includeUppercase.checked) selectedSets.push(filterChars(UPPER));
      if (includeLowercase.checked) selectedSets.push(filterChars(LOWER));
      if (includeNumbers.checked) selectedSets.push(filterChars(DIGITS));
      if (includeSymbols.checked) selectedSets.push(filterChars(SYMBOLS));
      if (includeSpaces.checked) selectedSets.push(" ");

      selectedSets = selectedSets.filter((s) => s.length > 0);
      pool = uniqueChars(selectedSets.join(""));

      if (pool.length === 0) {
        notices.push("Select at least one character set — defaulting to lowercase.");
        includeLowercase.checked = true;
        pool = filterChars(LOWER) || LOWER;
        selectedSets = [pool];
      }
    }

    const useNoRepeat = noRepeatCharacters.checked;
    const actuallyNoRepeat = useNoRepeat && length <= pool.length;
    if (useNoRepeat && length > pool.length) {
      notices.push(`No-repeat needs at least ${length} unique characters (pool has ${pool.length}); allowing repeats.`);
    }

    const chars = [];
    const shouldRequireEach =
      customVal.length === 0 &&
      requireEachType.checked &&
      selectedSets.length > 1 &&
      length >= selectedSets.length;

    if (actuallyNoRepeat) {
      const used = new Set();
      if (shouldRequireEach) {
        for (const set of selectedSets) {
          const candidates = Array.from(set).filter((c) => !used.has(c));
          if (candidates.length > 0) {
            const picked = candidates[getSecureRandomInt(candidates.length)];
            chars.push(picked);
            used.add(picked);
          }
        }
      }
      const remaining = shuffleSecure(Array.from(pool).filter((c) => !used.has(c)));
      while (chars.length < length && remaining.length > 0) {
        chars.push(remaining.pop());
      }
      const result = shuffleSecure(chars).join("");
      const entropy = permEntropyBits(pool.length, result.length);
      passwordDisplay.textContent = result;
      updateStrengthMeter(entropy);
      setNotice(notices.join(" "));
      return;
    }

    if (shouldRequireEach) {
      for (const set of selectedSets) {
        chars.push(set[getSecureRandomInt(set.length)]);
      }
    }
    while (chars.length < length) {
      chars.push(pool[getSecureRandomInt(pool.length)]);
    }

    const result = shuffleSecure(chars).join("");
    const entropy = result.length * Math.log2(pool.length);
    passwordDisplay.textContent = result;
    updateStrengthMeter(entropy);
    setNotice(notices.join(" "));
  }

  function generatePassphrase() {
    const count = parseInt(wordCountSlider.value, 10);
    const sep = separatorSelect.value;
    const words = [];

    for (let i = 0; i < count; i++) {
      let word = WORD_LIST[getSecureRandomInt(WORD_LIST.length)];
      if (capitalizeWords.checked) {
        word = word.charAt(0).toUpperCase() + word.slice(1);
      }
      words.push(word);
    }

    let entropy = count * Math.log2(WORD_LIST.length);
    if (includeNumberWord.checked) {
      words.push(String(getSecureRandomInt(100)));
      entropy += Math.log2(100);
    }

    passwordDisplay.textContent = words.join(sep);
    updateStrengthMeter(entropy);
    setNotice(`Built from a ${WORD_LIST.length}-word list (8 bits/word).`);
  }

  function generate(event) {
    if (event) event.preventDefault();
    try {
      if (currentMode === "passphrase") {
        generatePassphrase();
      } else {
        generatePassword();
      }
    } catch (err) {
      passwordDisplay.textContent = "Unavailable";
      setNotice(err instanceof Error ? err.message : "Could not generate securely.");
      updateStrengthMeter(0);
    }
  }

  function resetAll() {
    lengthSlider.value = String(defaults.length);
    lengthValue.textContent = String(defaults.length);
    includeUppercase.checked = defaults.includeUppercase;
    includeLowercase.checked = defaults.includeLowercase;
    includeNumbers.checked = defaults.includeNumbers;
    includeSymbols.checked = defaults.includeSymbols;
    includeSpaces.checked = defaults.includeSpaces;
    customCharacterSet.value = defaults.customSet;
    requireEachType.checked = defaults.requireEachType;
    excludeSimilarCharacters.checked = defaults.excludeSimilar;
    excludeAmbiguousCharacters.checked = defaults.excludeAmbiguous;
    noRepeatCharacters.checked = defaults.noRepeat;

    savedToggleStates = null;
    standardToggleEls.forEach((el) => {
      el.disabled = false;
    });

    wordCountSlider.value = String(defaults.wordCount);
    wordCountValue.textContent = String(defaults.wordCount);
    separatorSelect.value = defaults.separator;
    capitalizeWords.checked = defaults.capitalizeWords;
    includeNumberWord.checked = defaults.includeNumberWord;

    setMode(defaults.mode);
  }

  // Event wiring
  modePasswordBtn.addEventListener("click", () => setMode("password"));
  modePassphraseBtn.addEventListener("click", () => setMode("passphrase"));

  lengthSlider.addEventListener("input", () => {
    lengthValue.textContent = lengthSlider.value;
    generate();
  });

  wordCountSlider.addEventListener("input", () => {
    wordCountValue.textContent = wordCountSlider.value;
    generate();
  });

  customCharacterSet.addEventListener("input", () => {
    const hasCustom = customCharacterSet.value.length > 0;
    if (hasCustom) {
      if (!savedToggleStates) {
        savedToggleStates = standardToggleEls.map((el) => el.checked);
      }
      standardToggleEls.forEach((el) => {
        el.disabled = true;
      });
    } else {
      standardToggleEls.forEach((el, idx) => {
        el.disabled = false;
        if (savedToggleStates) {
          el.checked = savedToggleStates[idx];
        }
      });
      savedToggleStates = null;
    }
    generate();
  });

  [
    includeUppercase,
    includeLowercase,
    includeNumbers,
    includeSymbols,
    includeSpaces,
    requireEachType,
    excludeSimilarCharacters,
    excludeAmbiguousCharacters,
    noRepeatCharacters,
    separatorSelect,
    capitalizeWords,
    includeNumberWord,
  ].forEach((el) => {
    el.addEventListener("change", generate);
  });

  form.addEventListener("submit", generate);
  regenBtn.addEventListener("click", generate);
  resetBtn.addEventListener("click", resetAll);

  copyBtn.addEventListener("click", async () => {
    const text = passwordDisplay.textContent;
    if (!text || text === "Generating…" || text === "Unavailable") return;

    const prev = copyBtn.textContent;
    try {
      await navigator.clipboard.writeText(text);
      copyBtn.textContent = "Copied!";
      setNotice("Copied to clipboard.");
    } catch {
      copyBtn.textContent = "Failed";
      setNotice("Clipboard blocked — select and copy manually.");
    }
    window.setTimeout(() => {
      copyBtn.textContent = prev;
    }, 1400);
  });

  generate();
})();
