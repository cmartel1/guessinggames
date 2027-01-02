(() => {
  const LETTERS = ["A", "B", "C", "D"];
  const CLASSES = ["a", "b", "c", "d"];
  const views = {
    auth: document.getElementById("authView"),
    lobby: document.getElementById("lobbyView"),
    question: document.getElementById("questionView"),
    board: document.getElementById("boardView"),
  };

  let state = null;
  let timerHandle = null;
  let revealTimer = null;
  let latest = { game: null, players: [], answers: [] };
  let secretQuestions = [];
  let lastFace = null;
  let selectedRound = null;

  function show(name) {
    Object.entries(views).forEach(([key, el]) => {
      el.classList.toggle("hidden", key !== name);
    });
  }

  function setError(id, message) {
    document.getElementById(id).textContent = message || "";
  }

  function isLoopbackHost(host) {
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  }

  function isPhoneJoinUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return (
        (url.protocol === "http:" || url.protocol === "https:") &&
        url.pathname.endsWith("/play.html") &&
        !isLoopbackHost(url.hostname) &&
        !url.username &&
        !url.password
      );
    } catch (_error) {
      return false;
    }
  }

  function pagePlayUrl() {
    if (location.protocol !== "http:" && location.protocol !== "https:") return "";
    return new URL("play.html", location.href).href;
  }

  async function lanJoinUrlFrom(origin) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 800);
    try {
      const res = await fetch(`${origin}/api/info`, {
        signal: ctrl.signal,
        cache: "no-store",
      });
      if (!res.ok) return "";
      const data = await res.json();
      return isPhoneJoinUrl(data && data.joinUrl) ? data.joinUrl : "";
    } catch (_error) {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }

  async function playJoinUrl() {
    const pageUrl = pagePlayUrl();
    if (isPhoneJoinUrl(pageUrl)) return pageUrl;

    const origins = [];
    if (location.protocol === "http:" || location.protocol === "https:") {
      origins.push(location.origin);
    }
    for (const port of [3001, 3012, 3002]) {
      origins.push(`http://127.0.0.1:${port}`);
    }

    for (const origin of [...new Set(origins)]) {
      const joinUrl = await lanJoinUrlFrom(origin);
      if (joinUrl) return joinUrl;
    }
    return "";
  }

  async function loadJoinInfo() {
    const joinUrl = await playJoinUrl();
    const joinEl = document.getElementById("joinUrl");
    const qrImage = document.getElementById("qrImage");
    joinEl.textContent = "";
    qrImage.removeAttribute("src");
    if (!joinUrl) {
      setError(
        "lobbyError",
        "Could not make a phone join link. Open host.html from the Mac Wi-Fi address, not localhost."
      );
      return;
    }
    const link = document.createElement("a");
    link.href = joinUrl;
    link.textContent = joinUrl;
    joinEl.appendChild(link);
    if (window.QRCode && typeof QRCode.toDataURL === "function") {
      qrImage.src = await QRCode.toDataURL(joinUrl, {
        width: 420,
        margin: 1,
        color: { dark: "#0f0f0f", light: "#ffffff" },
      });
    } else if (location.protocol === "http:" || location.protocol === "https:") {
      qrImage.src = `/api/qr?u=${encodeURIComponent(joinUrl)}&t=${Date.now()}`;
    }
    setError("lobbyError", "");
  }

  function renderPlayers(players) {
    const chips = document.getElementById("playerChips");
    chips.innerHTML = "";
    players.forEach((player) => {
      const chip = document.createElement("span");
      chip.className = "chip" + (player.connected ? "" : " offline");
      chip.textContent = player.nickname;
      chips.appendChild(chip);
    });
  }

  function currentFace() {
    const index = state && Number.isInteger(state.questionIndex) ? state.questionIndex : -1;
    if (index >= 0 && secretQuestions[index] && secretQuestions[index].image) {
      return secretQuestions[index];
    }
    const options = state && state.question && state.question.options;
    if (Array.isArray(options) && secretQuestions.length) {
      const match = secretQuestions.find(
        (entry) =>
          entry &&
          entry.image &&
          Array.isArray(entry.options) &&
          entry.options.join("|") === options.join("|")
      );
      if (match) return match;
    }
    return lastFace;
  }

  async function loadLocalFaces() {
    if (secretQuestions.length) return;
    try {
      const response = await fetch("questions.json", { cache: "no-store" });
      if (!response.ok) return;
      const questions = await response.json();
      if (!Array.isArray(questions) || !questions.length) return;
      secretQuestions = questions;
      if (state && (state.phase === "question" || state.phase === "reveal")) {
        renderFace(false);
      }
    } catch (_error) {
      // The host can still reset if the photo list cannot load.
    }
  }

  function answerLit() {
    return Boolean(state && state.question && state.question.answer != null);
  }

  function renderFace(revealName) {
    const face = currentFace();
    const image = document.getElementById("personImage");
    const nameEl = document.getElementById("questionText");
    const missing = document.getElementById("photoMissing");
    if (face && face.image) {
      lastFace = face;
      image.src = face.image;
      image.alt = revealName && face.name ? face.name : "Person to guess";
      image.classList.remove("hidden");
      missing.classList.add("hidden");
    } else if (lastFace && lastFace.image && state && (state.phase === "question" || state.phase === "reveal")) {
      image.src = lastFace.image;
      image.alt = "Person to guess";
      image.classList.remove("hidden");
      missing.classList.add("hidden");
    } else {
      image.removeAttribute("src");
      image.alt = "Person to guess";
      image.classList.add("hidden");
      missing.classList.toggle("hidden", !face);
    }
    nameEl.textContent = "";
    nameEl.classList.add("hidden");
  }

  function renderHostOptions() {
    const root = document.getElementById("hostOptions");
    const options = state && state.question && state.question.options;
    if (!state || state.phase !== "reveal" || !options) {
      root.classList.add("hidden");
      root.innerHTML = "";
      return;
    }
    const tallies = (state.reveal && state.reveal.tallies) || [0, 0, 0, 0];
    const answered =
      (state.reveal && Number.isInteger(state.reveal.answered)
        ? state.reveal.answered
        : tallies.reduce((sum, count) => sum + (count || 0), 0)) || 0;
    const lit = answerLit();
    const correct = lit ? state.question.answer : null;
    root.classList.remove("hidden");
    root.innerHTML = "";
    options.forEach((text, index) => {
      const votes = tallies[index] || 0;
      const pct = answered ? Math.round((votes / answered) * 100) : 0;
      const item = document.createElement("div");
      item.className = `option ${CLASSES[index]}`;
      if (lit) {
        if (index === correct) item.classList.add("correct");
        else item.classList.add("dim");
      }
      item.innerHTML = `<span class="letter">${LETTERS[index]}</span><span class="option-label"></span><span class="tally"></span>`;
      item.querySelector(".option-label").textContent = text;
      item.querySelector(".tally").textContent = `${pct}%`;
      root.appendChild(item);
    });
  }

  function renderBoard(rows) {
    const body = document.getElementById("boardBody");
    body.innerHTML = "";
    if (!rows.length) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td colspan="3">No scores yet.</td>`;
      body.appendChild(tr);
      return;
    }
    rows.forEach((row) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td></td><td></td><td class="score"></td>`;
      tr.children[0].textContent = String(row.rank);
      tr.children[1].textContent = row.nickname;
      tr.children[2].textContent = String(row.score);
      body.appendChild(tr);
    });
  }

  function tickTimer() {
    if (!state || state.phase !== "question" || !state.endsAt) return;
    const remaining = Math.max(0, Math.ceil((state.endsAt - Date.now()) / 1000));
    document.getElementById("timer").textContent = String(remaining);
  }

  function startTimer() {
    clearInterval(timerHandle);
    tickTimer();
    timerHandle = setInterval(tickTimer, 200);
  }

  function scheduleReveal() {
    clearTimeout(revealTimer);
    if (!state || state.phase !== "question" || !state.endsAt) return;
    const wait = Math.max(0, state.endsAt - Date.now());
    revealTimer = setTimeout(() => {
      GuessingGamesFirebase.revealQuestion().catch((error) => {
        setError("lobbyError", GuessingGamesFirebase.friendlyError(error));
      });
    }, wait + 30);
  }

  function maybeRevealEarly() {
    if (!state || state.phase !== "question") return;
    if (state.playerCount > 0 && state.answeredCount >= state.playerCount) {
      GuessingGamesFirebase.revealQuestion().catch((error) => {
        setError("lobbyError", GuessingGamesFirebase.friendlyError(error));
      });
    }
  }

  function render(next) {
    state = next;
    if (state.phase === "lobby") {
      lastFace = null;
      show("lobby");
      document.getElementById("playerCount").textContent = String(state.playerCount);
      document.getElementById("playerHint").textContent = state.playerCount
        ? `${state.playerCount} ${state.playerCount === 1 ? "player" : "players"} ready`
        : "Waiting for players…";
      document.getElementById("startBtn").disabled = state.playerCount < 1 || selectedRound !== 1;
      document.querySelectorAll(".round-btn").forEach((button) => {
        button.classList.toggle("selected", Number(button.dataset.round) === selectedRound);
      });
      renderPlayers(state.players.filter((player) => player.connected));
      const qrWrap = document.getElementById("qrWrap");
      const lobbyLayout = document.getElementById("lobbyLayout");
      const roundReady = selectedRound === 1;
      qrWrap.classList.toggle("hidden", !roundReady);
      lobbyLayout.classList.toggle("waiting-round", !roundReady);
      if (roundReady) loadJoinInfo();
      else {
        document.getElementById("joinUrl").textContent = "";
        document.getElementById("qrImage").removeAttribute("src");
      }
      return;
    }

    if (state.phase === "question" || state.phase === "reveal") {
      show("question");
      const lit = state.phase === "reveal" && answerLit();
      const questionView = document.getElementById("questionView");
      questionView.classList.toggle("revealing", state.phase === "reveal");
      document.getElementById("questionMeta").textContent =
        `Question ${state.questionNumber} of ${state.totalQuestions}`;
      document.getElementById("answeredMeta").textContent =
        `${state.answeredCount} of ${state.playerCount} answered`;
      document.getElementById("categoryLabel").textContent = "Who is this?";
      document.getElementById("timer").classList.toggle("hidden", state.phase === "reveal");
      document.getElementById("categoryLabel").classList.toggle("hidden", state.phase === "reveal");
      renderFace(false);
      if (!currentFace()) loadLocalFaces();
      renderHostOptions();
      document.getElementById("revealActions").classList.toggle("hidden", state.phase !== "reveal");
      if (state.phase === "question") {
        startTimer();
        scheduleReveal();
        maybeRevealEarly();
      } else {
        clearInterval(timerHandle);
        clearTimeout(revealTimer);
        const last = state.questionNumber >= state.totalQuestions;
        document.getElementById("showCorrectBtn").classList.toggle("hidden", lit);
        document.getElementById("leaderboardBtn").classList.toggle("hidden", !lit);
        document.getElementById("leaderboardBtn").textContent = "Leaderboard";
        document.getElementById("nextBtn").classList.toggle("hidden", !lit);
        document.getElementById("nextBtn").textContent = last ? "See final scores" : "Next question";
      }
      return;
    }

    if (state.phase === "leaderboard" || state.phase === "finished") {
      show("board");
      const finished = state.phase === "finished";
      document.getElementById("boardEyebrow").textContent = finished ? "Final results" : "Leaderboard";
      document.getElementById("boardTitle").textContent = finished ? "Final top 10" : "Top 10";
      document.getElementById("boardSubtitle").textContent = finished
        ? "Thanks for playing Guessing Games Live."
        : "Top 10 players right now.";
      renderBoard(state.leaderboard);
      document.getElementById("continueBtn").classList.toggle("hidden", finished);
      document.getElementById("againBtn").classList.toggle("hidden", !finished);
    }
  }

  function onLiveUpdate(payload) {
    if (payload.error) {
      setError(GuessingGamesFirebase.hostUnlocked() ? "lobbyError" : "authError", payload.error);
      return;
    }
    latest = payload;
    if (!payload.game) return;
    if (!GuessingGamesFirebase.hostUnlocked()) return;
    render(GuessingGamesFirebase.hostState(payload.game, payload.players, payload.answers));
  }

  function onSecretQuestions(questions) {
    const next = Array.isArray(questions) ? questions : [];
    if (!next.length && state && (state.phase === "question" || state.phase === "reveal")) {
      loadLocalFaces();
      return;
    }
    secretQuestions = next;
    if (!latest.game || !GuessingGamesFirebase.hostUnlocked() || !state) return;
    if (state.phase === "question" || state.phase === "reveal") {
      renderFace(false);
    }
  }

  async function unlock(password) {
    try {
      const result = await GuessingGamesFirebase.unlockHost(password);
      if (!result.ok) {
        setError("authError", result.error || "Could not unlock.");
        return;
      }
      setError("authError", "");
      if (latest.game) {
        render(GuessingGamesFirebase.hostState(latest.game, latest.players, latest.answers));
      }
    } catch (error) {
      setError("authError", GuessingGamesFirebase.friendlyError(error));
    }
  }

  document.getElementById("authForm").addEventListener("submit", (event) => {
    event.preventDefault();
    unlock(document.getElementById("password").value);
  });

  document.querySelectorAll(".round-btn").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.disabled) return;
      const round = Number(button.dataset.round);
      if (round !== 1) return;
      selectedRound = round;
      if (state && state.phase === "lobby") render(state);
    });
  });

  document.getElementById("startBtn").addEventListener("click", async () => {
    try {
      const result = await GuessingGamesFirebase.startGame(selectedRound);
      setError("lobbyError", result && result.ok ? "" : (result && result.error) || "Could not start.");
    } catch (error) {
      setError("lobbyError", GuessingGamesFirebase.friendlyError(error));
    }
  });

  document.getElementById("showCorrectBtn").addEventListener("click", async () => {
    const result = await GuessingGamesFirebase.showCorrectAnswer();
    setError("lobbyError", result && result.ok ? "" : (result && result.error) || "Could not show the answer.");
  });

  document.getElementById("leaderboardBtn").addEventListener("click", async () => {
    const result = await GuessingGamesFirebase.showLeaderboard();
    setError("lobbyError", result && result.ok ? "" : (result && result.error) || "Could not show the leaderboard.");
  });

  document.getElementById("nextBtn").addEventListener("click", async () => {
    const result = await GuessingGamesFirebase.continueFromReveal();
    setError("lobbyError", result && result.ok ? "" : (result && result.error) || "Could not continue.");
  });

  document.getElementById("continueBtn").addEventListener("click", async () => {
    const result = await GuessingGamesFirebase.continueFromLeaderboard();
    setError("lobbyError", result && result.ok ? "" : (result && result.error) || "Could not continue.");
  });

  document.getElementById("againBtn").addEventListener("click", async () => {
    selectedRound = null;
    await GuessingGamesFirebase.playAgain();
  });

  async function resetToLobby() {
    try {
      await GuessingGamesFirebase.playAgain();
      lastFace = null;
      secretQuestions = [];
      selectedRound = null;
      setError("lobbyError", "");
    } catch (error) {
      setError("lobbyError", GuessingGamesFirebase.friendlyError(error));
    }
  }

  document.getElementById("resetLobbyBtn").addEventListener("click", async () => {
    try {
      await GuessingGamesFirebase.clearPlayers();
      lastFace = null;
      secretQuestions = [];
      selectedRound = null;
      setError("lobbyError", "");
    } catch (error) {
      setError("lobbyError", GuessingGamesFirebase.friendlyError(error));
    }
  });
  document.getElementById("resetGameBtn").addEventListener("click", resetToLobby);
  document.getElementById("resetBoardBtn").addEventListener("click", resetToLobby);

  document.getElementById("fullscreenBtn").addEventListener("click", async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch (_error) {
      // Fullscreen may be unavailable.
    }
  });

  const configError = GuessingGamesFirebase.configError();
  if (configError) {
    setError("authError", configError);
    return;
  }

  GuessingGamesFirebase.init()
    .then(() => {
      GuessingGamesFirebase.listen(onLiveUpdate);
      GuessingGamesFirebase.listenSecrets(onSecretQuestions);
      if (GuessingGamesFirebase.hostUnlocked()) unlock("");
    })
    .catch((error) => {
      setError("authError", GuessingGamesFirebase.friendlyError(error));
    });
})();
