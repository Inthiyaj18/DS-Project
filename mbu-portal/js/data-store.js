/* =====================================================================
   data-store.js  -  Editable data layer with localStorage persistence
   Falls back to built-in defaults from data.js. Supports export/import/reset.

   Saving is transactional: setState() only updates the in-memory state
   after the write to localStorage succeeded, and returns false when the
   browser refused the write (quota / private mode / blocked storage).
   Callers must check for false and tell the user instead of showing a
   "saved" confirmation that will disappear on reload.
   ===================================================================== */
(function () {
  const STORAGE_KEY = "mbu-portal-data-v1";
  const LEGACY_CUSTOM_KEY = "mbu-custom-experiments";

  /* Bump this whenever new built-in experiments / modules are added.
     A browser that saved data with an older version gets the missing
     built-in entries appended once, so new content is never hidden by
     an old localStorage snapshot (saved edits are kept). */
  const CONTENT_VERSION = 4;

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj || null));
  }

  function loadDefaults() {
    const defaults = {
      contentVersion: CONTENT_VERSION,
      profile: (typeof profile !== "undefined") ? clone(profile) : {},
      socialLinks: (typeof socialLinks !== "undefined") ? clone(socialLinks) : {},
      learningSuggestions: (typeof learningSuggestions !== "undefined") ? clone(learningSuggestions) : [],
      subjects: (typeof subjectConfigs !== "undefined") ? clone(subjectConfigs) : [],
      experimentConfigs: (typeof experimentConfigs !== "undefined") ? clone(experimentConfigs) : [],
      moduleConfigs: (typeof moduleConfigs !== "undefined") ? clone(moduleConfigs) : [],
      /* Uploaded project folders. Intentionally empty by default: the portal
         ships with no sample projects, they are added in Edit Mode. */
      projects: [],
      /* Hackathon entries. Also intentionally empty by default; added in
         Edit Mode on hackathon.html and exported with the bundle. */
      hackathons: [],
      /* Starter skills the student has learned, wants to learn, has built
         hands-on, and certifications (none by default).  Defined in data.js
         and managed in Edit Mode on skills.html. */
      skills: (typeof defaultSkills !== "undefined")
        ? clone(defaultSkills)
        : { learned: [], toLearn: [], handsOn: [], certifications: [] },
      /* Starter career options; defined in data.js and managed in Edit
         Mode on career.html. */
      careers: (typeof defaultCareers !== "undefined") ? clone(defaultCareers) : []
    };
    return defaults;
  }

  function fallbackSubjectId(data) {
    if (data && Array.isArray(data.subjects) && data.subjects[0] && data.subjects[0].id) {
      return data.subjects[0].id;
    }
    return (typeof SUBJECT_DEFAULT_ID !== "undefined") ? SUBJECT_DEFAULT_ID : "data-science";
  }

  /* A subject may reuse the ids "01", "1", ... so a bare id is not a
     unique key. Migration must compare the (subject, id) pair. */
  function entryKey(entry, fallback) {
    if (!entry || entry.id == null) return "";
    return String(entry.subjectId || fallback || "") + ":" + String(entry.id);
  }

  /* Guarantees a valid `subjects` array and that every module /
     experiment points at an existing subject.  Old exports (saved
     before subjects existed) are migrated automatically, so nothing is
     ever lost and no content is orphaned. */
  function ensureSubjects(data) {
    if (!Array.isArray(data.subjects) || !data.subjects.length) {
      data.subjects = (typeof subjectConfigs !== "undefined") ? clone(subjectConfigs) : [];
    }
    const known = {};
    data.subjects.forEach(function (s) { if (s && s.id) known[s.id] = true; });
    const fallback = fallbackSubjectId(data);
    if (Array.isArray(data.experimentConfigs)) {
      data.experimentConfigs.forEach(function (c) {
        if (!c.subjectId || !known[c.subjectId]) c.subjectId = fallback;
      });
    }
    if (Array.isArray(data.moduleConfigs)) {
      data.moduleConfigs.forEach(function (c) {
        if (!c.subjectId || !known[c.subjectId]) c.subjectId = fallback;
      });
    }
    return data;
  }

  /* ---------------- import validation / repair ---------------------- */
  function asString(value, fallback) {
    return value == null ? (fallback || "") : String(value);
  }
  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }
  function asObject(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }

  /* A malformed record used to crash every page in buildExperiment()
     (cfg.subs.map) or module.js.  Repair the known required shape so one
     bad imported field cannot blank the whole portal. */
  /* Experiments belong to one module of their subject (split by
     concept).  Snapshots saved before moduleId existed get the
     built-in assignment for the same experiment id, so the grouping
     appears without a reset; custom experiments stay unassigned (""). */
  function builtinModuleId(cfg) {
    if (typeof experimentConfigs === "undefined" || !Array.isArray(experimentConfigs)) return "";
    for (let i = 0; i < experimentConfigs.length; i++) {
      const hit = experimentConfigs[i];
      if (!hit || String(hit.id) !== String(cfg.id)) continue;
      if (hit.subjectId && cfg.subjectId && String(hit.subjectId) !== String(cfg.subjectId)) continue;
      return hit.moduleId == null ? "" : hit.moduleId;
    }
    return "";
  }

  function normalizeExperimentConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return null;
    const dataset = asObject(cfg.dataset);
    return {
      id: asString(cfg.id),
      subjectId: asString(cfg.subjectId),
      moduleId: cfg.moduleId == null ? builtinModuleId(cfg) : cfg.moduleId,
      name: asString(cfg.name, "Untitled experiment"),
      topic: asString(cfg.topic, asString(cfg.name)),
      tools: asArray(cfg.tools),
      description: asString(cfg.description, asString(cfg.overview)),
      overview: asString(cfg.overview, asString(cfg.description)),
      aim: asString(cfg.aim),
      problem: asString(cfg.problem, asString(cfg.problemStatement)),
      youtube: asString(cfg.youtube),
      github: asString(cfg.github),
      dataset: {
        name: asString(dataset.name, "To be specified"),
        source: asString(dataset.source, "To be specified"),
        records: asString(dataset.records, "To be specified"),
        features: asString(dataset.features, "To be specified"),
        types: asString(dataset.types, "To be specified")
      },
      methodology: asArray(cfg.methodology),
      analysis: asString(cfg.analysis),
      results: asString(cfg.results),
      architecture: asArray(cfg.architecture),
      subs: asArray(cfg.subs).map(function (sub) {
        const row = asArray(sub);
        return [
          asString(row[0], "Untitled task"),
          asString(row[1], "To complete this task."),
          asString(row[2]),
          asString(row[3]),
          asString(row[4]),
          asString(row[5]),
          asString(row[6]),
          asArray(row[7])
        ];
      }),
      files: asArray(cfg.files),
      custom: Boolean(cfg.custom)
    };
  }

  /* Daily notes are dated class notes tied to one topic of the module.
     Repair imported entries to a known shape so one bad record cannot
     break the module page. */
  function normalizeDailyNotes(list) {
    return asArray(list)
      .filter((n) => n && typeof n === "object" && !Array.isArray(n))
      .map((n, i) => {
        const f = (n.file && typeof n.file === "object" && !Array.isArray(n.file))
          ? n.file : null;
        return {
          id: asString(n.id, "note-" + (i + 1)),
          date: asString(n.date),
          topic: asString(n.topic),
          text: asString(n.text),
          file: f ? {
            id: asString(f.id),
            name: asString(f.name, "file"),
            type: asString(f.type),
            size: Number(f.size) || 0,
            url: asString(f.url)
          } : null,
          createdAt: asString(n.createdAt),
          updatedAt: asString(n.updatedAt)
        };
      });
  }

  function normalizeModuleConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return null;
    return {
      id: cfg.id == null ? "" : cfg.id,
      subjectId: asString(cfg.subjectId),
      title: asString(cfg.title, "Untitled module"),
      summary: asString(cfg.summary),
      overview: asString(cfg.overview),
      topics: asArray(cfg.topics),
      concepts: asArray(cfg.concepts),
      images: asArray(cfg.images),
      notes: asArray(cfg.notes),
      pdf: asString(cfg.pdf),
      pdfName: asString(cfg.pdfName),
      resources: asArray(cfg.resources),
      materials: asArray(cfg.materials),
      dailyNotes: normalizeDailyNotes(cfg.dailyNotes)
    };
  }

  /* Skills are stored as lists: what has been learned, what is still
     to be learned, hands-on experience, and certifications.  Anything
     else (older exports, hand-edited JSON) is repaired to that shape
     instead of blanking the page. */
  function normalizeSkills(value) {
    const skills = asObject(value);
    const list = (items) => asArray(items)
      .filter((item) => item && typeof item === "object" && !Array.isArray(item));
    return {
      learned: list(skills.learned),
      toLearn: list(skills.toLearn),
      handsOn: list(skills.handsOn),
      certifications: list(skills.certifications)
    };
  }

  function normalizeState(data) {
    data = asObject(data);
    data.profile = asObject(data.profile);
    data.socialLinks = asObject(data.socialLinks);
    data.learningSuggestions = asArray(data.learningSuggestions);
    data.subjects = asArray(data.subjects);
    data.experimentConfigs = asArray(data.experimentConfigs)
      .map(normalizeExperimentConfig).filter(Boolean);
    data.moduleConfigs = asArray(data.moduleConfigs)
      .map(normalizeModuleConfig).filter(Boolean);
    data.projects = asArray(data.projects);
    data.hackathons = asArray(data.hackathons);
    data.skills = normalizeSkills(data.skills);
    data.careers = asArray(data.careers);
    return ensureSubjects(data);
  }

  function loadStored() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  let lastError = "";
  function saveStored(data) {
    try {
      /* Compact JSON: the pretty-printed snapshot was ~30% larger and
         made quota failures much more likely. */
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      lastError = "";
      return true;
    } catch (e) {
      lastError = (e && (e.name || e.message)) ? String(e.name || e.message) : "storage error";
      return false;
    }
  }

  /* Appends built-in experiments / modules that an older saved snapshot
     does not know about. Stored entries win, so every edit is preserved;
     only missing (subject, id) pairs are added. Once the snapshot is
     stamped with the current CONTENT_VERSION it is left alone, which means
     experiments deleted later through Edit Mode stay deleted. */
  function upgradeContent(merged, def, stored) {
    const savedVersion = stored ? Number(stored.contentVersion) || 0 : CONTENT_VERSION;
    merged.contentVersion = savedVersion;
    if (savedVersion === CONTENT_VERSION) return merged;

    /* New built-in subjects (e.g. Cloud Computing) are appended by id;
       subjects the user deleted after this version stay deleted. */
    const subjectList = Array.isArray(merged.subjects) ? merged.subjects : [];
    const knownSubjects = {};
    subjectList.forEach(function (s) { if (s && s.id) knownSubjects[s.id] = true; });
    (def.subjects || []).forEach(function (s) {
      if (s && s.id && !knownSubjects[s.id]) subjectList.push(clone(s));
    });
    merged.subjects = subjectList;

    const fallback = fallbackSubjectId(merged);
    const experiments = Array.isArray(merged.experimentConfigs) ? merged.experimentConfigs : [];
    const knownExp = {};
    experiments.forEach(function (e) { if (e) knownExp[entryKey(e, fallback)] = true; });
    (def.experimentConfigs || []).forEach(function (e) {
      if (e && !knownExp[entryKey(e, fallback)]) experiments.push(clone(e));
    });
    merged.experimentConfigs = experiments;

    const modules = Array.isArray(merged.moduleConfigs) ? merged.moduleConfigs : [];
    const knownMod = {};
    modules.forEach(function (m) { if (m) knownMod[entryKey(m, fallback)] = true; });
    (def.moduleConfigs || []).forEach(function (m) {
      if (m && !knownMod[entryKey(m, fallback)]) modules.push(clone(m));
    });
    merged.moduleConfigs = modules;

    /* Starter skills and career options are appended per list by id, so
       a browser that saved an older (empty) snapshot gets the built-in
       ones once while its own entries are preserved.  Entries the user
       later deletes stay deleted because the snapshot is stamped below. */
    const skills = (merged.skills && typeof merged.skills === "object") ? merged.skills : {};
    ["learned", "toLearn", "handsOn", "certifications"].forEach(function (kind) {
      const list = Array.isArray(skills[kind]) ? skills[kind] : [];
      const known = {};
      list.forEach(function (e) { if (e && e.id != null) known[String(e.id)] = true; });
      const builtins = (def.skills && Array.isArray(def.skills[kind])) ? def.skills[kind] : [];
      builtins.forEach(function (e) {
        if (e && e.id != null && !known[String(e.id)]) {
          list.push(clone(e));
          known[String(e.id)] = true;
        }
      });
      skills[kind] = list;
    });
    merged.skills = skills;

    const careers = Array.isArray(merged.careers) ? merged.careers : [];
    const knownCareers = {};
    careers.forEach(function (c) { if (c && c.id != null) knownCareers[String(c.id)] = true; });
    (def.careers || []).forEach(function (c) {
      if (c && c.id != null && !knownCareers[String(c.id)]) {
        careers.push(clone(c));
        knownCareers[String(c.id)] = true;
      }
    });
    merged.careers = careers;

    merged.contentVersion = CONTENT_VERSION;
    return merged;
  }

  /* ---------------- legacy "Add Experiment" migration ---------------
     Older builds wrote custom experiments to their own localStorage key
     (mbu-custom-experiments).  That meant they were missing from Export /
     Import / Reset and collided with store ids.  Convert them once into
     ordinary experimentConfigs, then remove the old key after a
     successful save. */
  function fallbackLetters() {
    return (typeof LETTERS !== "undefined") ? LETTERS
      : "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  }

  function legacyToConfig(c, fallback) {
    if (!c || typeof c !== "object") return null;
    const num = Number(c.id);
    if (!num || Number.isNaN(num)) return null;
    const id = String(num).padStart(2, "0");
    const name = asString(c.name, "Custom experiment " + id);
    const description = asString(c.description, name);
    const subjectId = asString(c.subjectId, fallback || "");
    const names = asArray(c.subNames).filter(Boolean);
    if (!names.length) names.push("Main Task");
    const letters = fallbackLetters();
    const subs = names.slice(0, 7).map(function (subName, i) {
      const letter = letters[i] || String.fromCharCode(65 + i);
      const code = "# Experiment " + id + letter + ": " + subName + "\n" +
        "# Add your code here\nprint(\"Experiment " + id + letter + " - " + subName + "\")";
      return [
        subName,
        "To complete the task \"" + subName + "\" as part of " + name + ".",
        "This part of the experiment deals with \"" + subName + "\". Add a short explanation of the concept here so that another student can follow your work.",
        "Read the aim and problem statement|Prepare the dataset or input|Write the code|Run the code and capture the output|Record observations and the conclusion",
        code,
        "Experiment " + id + letter + " - " + subName,
        "Explain what the output shows and whether it matches your expectation."
      ];
    });
    return {
      id: id,
      subjectId: subjectId,
      moduleId: (c.moduleId == null ? "" : c.moduleId),
      name: name,
      topic: name,
      tools: ["Python 3", "Jupyter Notebook"],
      description: description,
      overview: description,
      aim: "To complete the experiment \"" + name + "\" and record the results.",
      problem: "Describe the problem that this experiment solves.",
      youtube: asString(c.youtube),
      github: asString(c.github),
      dataset: {
        name: "To be specified",
        source: "To be specified",
        records: "To be specified",
        features: "To be specified",
        types: "To be specified"
      },
      methodology: [
        "Understand the aim and the problem statement.",
        "Collect or load the dataset.",
        "Perform each sub-experiment in order.",
        "Record the outputs and observations.",
        "Write the analysis and conclusion."
      ],
      analysis: "Add the analysis of this experiment here.",
      results: "Add the results of this experiment here.",
      architecture: ["Dataset", "Data Collection", "Cleaning", "Preprocessing", "Analysis", "Results"],
      subs: subs,
      files: [],
      custom: true
    };
  }

  function readLegacyCustom() {
    try {
      const raw = localStorage.getItem(LEGACY_CUSTOM_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function migrateLegacyCustom(data) {
    const list = readLegacyCustom();
    if (!list.length) return false;
    const fallback = fallbackSubjectId(data);
    const known = {};
    data.experimentConfigs.forEach(function (e) { if (e) known[entryKey(e, fallback)] = true; });
    let added = 0;
    list.forEach(function (c) {
      const cfg = legacyToConfig(c, fallback);
      if (!cfg) return;
      cfg.subjectId = cfg.subjectId || fallback;
      const key = entryKey(cfg, fallback);
      if (known[key]) return;
      known[key] = true;
      data.experimentConfigs.push(cfg);
      added++;
    });
    return added > 0;
  }

  function clearLegacyCustom() {
    try { localStorage.removeItem(LEGACY_CUSTOM_KEY); } catch (e) { /* blocked */ }
  }

  function buildMerged() {
    const def = loadDefaults();
    const stored = loadStored();
    const merged = stored ? {
      contentVersion: Number(stored.contentVersion) || 0,
      profile: Object.assign({}, def.profile, stored.profile || {}),
      socialLinks: Object.assign({}, def.socialLinks, stored.socialLinks || {}),
      learningSuggestions: Array.isArray(stored.learningSuggestions) ? stored.learningSuggestions : def.learningSuggestions,
      subjects: Array.isArray(stored.subjects) && stored.subjects.length ? stored.subjects : def.subjects,
      experimentConfigs: Array.isArray(stored.experimentConfigs) ? stored.experimentConfigs : def.experimentConfigs,
      moduleConfigs: Array.isArray(stored.moduleConfigs) ? stored.moduleConfigs : def.moduleConfigs,
      projects: Array.isArray(stored.projects) ? stored.projects : def.projects,
      hackathons: Array.isArray(stored.hackathons) ? stored.hackathons : def.hackathons,
      skills: stored.skills || def.skills,
      careers: Array.isArray(stored.careers) ? stored.careers : def.careers
    } : def;
    if (stored) upgradeContent(merged, def, stored);
    const result = ensureSubjects(merged);

    /* One-time migration runs even when no snapshot exists yet. */
    const migrated = migrateLegacyCustom(result);
    normalizeState(result);

    const versionChanged = !stored || (Number(stored.contentVersion) || 0) !== CONTENT_VERSION;
    /* Persist the upgrade immediately so it happens only once.  If the
       write fails the legacy key stays put, but duplicate detection makes
       the next migration idempotent. */
    if (versionChanged || migrated) {
      if (saveStored(result)) clearLegacyCustom();
    }
    return result;
  }

  let state = buildMerged();

  /* ---------------- public API -------------------------------------- */
  function getState() {
    return clone(state);
  }

  function setState(next) {
    if (!next || typeof next !== "object") return false;
    const def = loadDefaults();
    const merged = {
      contentVersion: next.contentVersion != null
        ? (Number(next.contentVersion) || 0)
        : (state.contentVersion || CONTENT_VERSION),
      profile: next.profile || state.profile,
      socialLinks: next.socialLinks || state.socialLinks,
      learningSuggestions: next.learningSuggestions || state.learningSuggestions,
      subjects: next.subjects || state.subjects,
      experimentConfigs: next.experimentConfigs || state.experimentConfigs,
      moduleConfigs: next.moduleConfigs || state.moduleConfigs,
      projects: next.projects || state.projects,
      hackathons: next.hackathons || state.hackathons,
      skills: next.skills || state.skills,
      careers: next.careers || state.careers
    };
    /* Imports of pre-version backups get the new built-in entries too. */
    upgradeContent(merged, def, { contentVersion: merged.contentVersion });
    const candidate = normalizeState(ensureSubjects(merged));

    /* No in-memory update when the write failed: this keeps what the user
       sees consistent with what a reload will load. */
    if (!saveStored(candidate)) {
      try {
        window.dispatchEvent(new CustomEvent("mbu:storage-error", {
          detail: { message: "Browser storage is full or blocked.", error: lastError }
        }));
      } catch (e) { /* CustomEvent unsupported */ }
      return false;
    }

    state = candidate;
    window.dispatchEvent(new CustomEvent("mbu:data-changed"));
    return state;
  }

  function resetToDefaults() {
    state = normalizeState(loadDefaults());
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* blocked */ }
    if (window.MBUFiles && typeof window.MBUFiles.clear === "function") {
      window.MBUFiles.clear();
    }
    window.dispatchEvent(new CustomEvent("mbu:data-changed"));
  }

  /* Add / remove the experiments created by the "+ Add Experiment" modal.
     Keeping them in MBUData means they are exported, imported, reset and
     subject-scoped like every other experiment. */
  function addCustomExperiment(input) {
    if (!input || typeof input !== "object") return false;
    const cfg = legacyToConfig(input, fallbackSubjectId(state));
    if (!cfg) return false;
    const subjectId = cfg.subjectId || fallbackSubjectId(state);
    cfg.subjectId = subjectId;
    const exists = state.experimentConfigs.some(function (e) {
      return entryKey(e, fallbackSubjectId(state)) === entryKey(cfg, subjectId);
    }) || state.experimentConfigs.some(function (e) {
      return String(e.subjectId) === String(subjectId) && String(e.id) === String(cfg.id);
    });
    if (exists) return false;
    const list = state.experimentConfigs.concat([cfg]);
    return setState({ experimentConfigs: list }) !== false;
  }

  function removeCustomExperiment(id, subjectId) {
    const num = Number(id);
    if (!num || Number.isNaN(num)) return false;
    const sid = subjectId || fallbackSubjectId(state);
    const list = state.experimentConfigs.filter(function (e) {
      if (!e || !e.custom) return true;
      return !(String(e.subjectId) === String(sid) && Number(e.id) === num);
    });
    if (list.length === state.experimentConfigs.length) return false;
    return setState({ experimentConfigs: list }) !== false;
  }

  /* Legacy JSON-only export/import kept for compatibility.  The Edit Mode
     toolbar prefers MBUTransfer (js/transfer.js), which bundles uploaded
     files as a .zip; this fallback still works if that script is absent. */
  function stamp() {
    const d = new Date();
    return d.getFullYear() + "-" +
      String(d.getMonth() + 1).padStart(2, "0") + "-" +
      String(d.getDate()).padStart(2, "0");
  }

  function exportJSON() {
    const payload = getState();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "digital-library-data-" + stamp() + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function importJSON(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function (ev) {
        try {
          const parsed = JSON.parse(ev.target.result);
          if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.experimentConfigs)) {
            throw new Error("Missing experimentConfigs");
          }
          if (setState(parsed) === false) throw new Error("Browser storage is full or blocked");
          resolve();
        } catch (e) { reject(e); }
      };
      reader.onerror = function () { reject(new Error("Could not read the file")); };
      reader.readAsText(file);
    });
  }

  window.MBUData = {
    getState,
    setState,
    resetToDefaults,
    addCustomExperiment,
    removeCustomExperiment,
    exportJSON,
    importJSON,
    storageKey: STORAGE_KEY,
    legacyCustomKey: LEGACY_CUSTOM_KEY,
    get lastError() { return lastError; }
  };
})();
