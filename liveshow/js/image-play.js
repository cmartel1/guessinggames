(() => {
  const LETTERS = ["A", "B", "C", "D"];
  const CLASSES = ["a", "b", "c", "d"];
  const roundInfo = window.GuessingGamesImageRound;

  const views = {
    join: document.getElementById("joinView"),
    wait: document.getElementById("waitView"),
    answer: document.getElementById("answerView"),
    result: document.getElementById("resultView"),
    board: document.getElementById("boardView"),
  };

  let state = null;
  let timerHandle = null;
  let session = null;
  let latest = { game: null, players: [], answers: [] };
  let secretQuestions = [];
  let playListen = null;
  const faceCache = new Map();
  let pendingFace = "";
  const NICKNAME_KEY = "ggl-nickname";
  const SESSION_KEY = "ggl-player";

  function show(name) {
    Object.entries(views).forEach(([key, el]) => {
      el.classList.toggle("hidden", key !== name);
    });
  }

  function clearSavedPlayerKeys() {
    localStorage.removeItem(NICKNAME_KEY);
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  }

  function saveSession(playerId, token, nickname) {
    session = { playerId, token, nickname };
    if (playListen) playListen.setPlayerId(playerId);
  }

  function clearSession() {
    session = null;
    clearSavedPlayerKeys();
    if (playListen) playListen.setPlayerId(null);
  }

  async function joinWithNickname(nickname) {
    const result = await GuessingGamesFirebase.joinPlayer(nickname);
    if (!result || !result.ok) return result;
    saveSession(result.playerId, result.token, result.nickname);
    if (latest.game) onLiveUpdate(latest);
    return result;
  }

  function tickTimer() {
    if (!state || state.phase !== "question" || !state.endsAt) return;
    const remaining = Math.max(0, Math.ceil((state.endsAt - Date.now()) / 1000));
    document.getElementById("playTimer").textContent = String(remaining);
  }

  function startTimer() {
    clearInterval(timerHandle);
    tickTimer();
    timerHandle = setInterval(tickTimer, 200);
  }

  function currentFace() {
    const index = latest.game && Number.isInteger(latest.game.questionIndex) ? latest.game.questionIndex : -1;
    return index >= 0 ? secretQuestions[index] || null : null;
  }

  function loadFace(src) {
    if (!src) return Promise.resolve(null);
    if (faceCache.has(src)) return faceCache.get(src);
    const promise = new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(src);
      image.onerror = () => resolve(null);
      image.src = src;
    });
    faceCache.set(src, promise);
    return promise;
  }

  function preloadFaces(questions) {
    (questions || []).forEach((entry) => {
      if (entry && entry.image) loadFace(entry.image);
    });
  }

  function applyDifficulty(image, questionNumber) {
    image.className = "person-photo play-person-photo";
    const level = Math.max(1, Math.min(10, Number(questionNumber) || 1));
    if (level > 1) image.classList.add(`difficulty-${level}`);
  }

  function renderFace() {
    const image = document.getElementById("playPersonImage");
    const missing = document.getElementById("playPhotoMissing");
    const face = currentFace();
    applyDifficulty(image, state && state.questionNumber);
    if (face && face.image) {
      image.src = face.image;
      image.alt = "Item to guess";
      image.classList.remove("hidden");
      missing.classList.add("hidden");
    } else {
      image.removeAttribute("src");
      image.alt = "Item to guess";
      image.classList.add("hidden");
      missing.classList.toggle("hidden", !face);
      missing.textContent = "Photo not uploaded yet.";
    }
  }

  function resultIndex(next) {
    return next.correctIndex != null ? next.correctIndex : null;
  }

  function pointsEarned(next, correctIndex) {
    if (correctIndex == null) return 0;
    if (next.phase === "reveal") return next.lastPoints || 0;
    if (next.selected == null || next.selected !== correctIndex) return 0;
    return GuessingGamesFirebase.previewPoints(next.elapsedMs);
  }

  function renderOptions(options, selected, locked, correctIndex) {
    const root = document.getElementById("playOptions");
    root.innerHTML = "";
    if (!Array.isArray(options)) return;
    options.forEach((text, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `option ${CLASSES[index]}`;
      btn.disabled = locked;
      if (correctIndex != null) {
        if (index === correctIndex) btn.classList.add("correct");
        else if (selected === index) btn.classList.add("wrong");
        else btn.classList.add("dim");
      } else if (locked && selected === index) {
        btn.classList.add("locked-in");
      } else if (locked) {
        btn.classList.add("dim");
      }
      btn.innerHTML = `<span class="letter">${LETTERS[index]}</span><span></span>`;
      btn.querySelector("span:last-child").textContent = text;
      btn.addEventListener("click", async () => {
        if (!session) return;
        const result = await GuessingGamesFirebase.submitAnswer(session.playerId, session.token, index);
        if (!result || !result.ok) {
          document.getElementById("playHint").textContent =
            (result && result.error) || "Could not send that answer.";
          document.getElementById("playHint").classList.remove("hidden");
        }
      });
      root.appendChild(btn);
    });
  }

  function renderPoints(next, correctIndex) {
    const bar = document.getElementById("playPoints");
    const showResult = correctIndex != null;
    if (!showResult) {
      bar.classList.add("hidden");
      return;
    }
    const correct = next.selected === correctIndex;
    const points = pointsEarned(next, correctIndex);
    bar.classList.remove("hidden");
    bar.className = `result-banner ${correct ? "good" : "bad"}`;
    bar.textContent = `+${points}`;
  }

  function renderBoard(rows, nickname) {
    const body = document.getElementById("playBoardBody");
    body.innerHTML = "";
    (rows || []).forEach((row) => {
      const tr = document.createElement("tr");
      if (row.nickname === nickname) tr.classList.add("you");
      tr.innerHTML = `<td></td><td></td><td class="score"></td>`;
      tr.children[0].textContent = String(row.rank);
      tr.children[1].textContent = row.nickname;
      tr.children[2].textContent = String(row.score);
      body.appendChild(tr);
    });
  }

  function showQuestion(next) {
    show("answer");
    document.getElementById("playMeta").textContent =
      `Question ${next.questionNumber} of ${next.totalQuestions}`;
    const hint = document.getElementById("playHint");
    const correctIndex = resultIndex(next);
    if (correctIndex != null) {
      hint.textContent = "";
      hint.classList.add("hidden");
    } else if (next.answered || next.phase === "reveal") {
      hint.textContent = "Locked in. Waiting for host...";
      hint.classList.remove("hidden");
    } else {
      hint.textContent = "Look at the picture, then tap the answer.";
      hint.classList.remove("hidden");
    }
    renderFace();
    renderOptions(
      next.options,
      next.selected,
      next.answered || next.phase === "reveal",
      correctIndex
    );
    renderPoints(next, correctIndex);
    if (next.phase === "question") startTimer();
    else {
      clearInterval(timerHandle);
      document.getElementById("playTimer").textContent = "0";
    }
  }

  function render(next) {
    state = next;
    if (!state || !state.nickname) {
      show("join");
      return;
    }

    if (state.connected === false) {
      clearSession();
      show("join");
      return;
    }

    if (state.phase === "lobby") {
      show("wait");
      document.getElementById("waitName").textContent = state.nickname;
      document.getElementById("waitCount").textContent = String(state.playerCount);
      document.getElementById("waitMessage").textContent = "Waiting for the host to start…";
      return;
    }

    if (state.phase === "question" || state.phase === "reveal") {
      const face = currentFace();
      const src = face && face.image;
      if (!face) {
        show("wait");
        document.getElementById("waitName").textContent = state.nickname;
        document.getElementById("waitCount").textContent = String(state.playerCount);
        document.getElementById("waitMessage").textContent = "Getting the question…";
        return;
      }
      if (!src) {
        showQuestion(state);
        return;
      }
      const questionNumber = state.questionNumber;
      const phase = state.phase;
      pendingFace = src;
      loadFace(src).then(() => {
        if (!state || state.questionNumber !== questionNumber || state.phase !== phase) return;
        showQuestion(state);
      });
      return;
    }

    if (state.phase === "leaderboard" || state.phase === "finished") {
      show("board");
      document.getElementById("playBoardSubtitle").textContent =
        state.phase === "finished"
          ? `Final score: ${state.score} points · rank #${state.rank}`
          : `Your score: ${state.score} points · rank #${state.rank}`;
      renderBoard(state.leaderboard, state.nickname);
    }
  }

  function onLiveUpdate(payload) {
    if (payload.error) {
      document.getElementById("joinError").textContent = payload.error;
      return;
    }
    latest = payload;
    if (!payload.game) return;
    if (!session) return;
    const next = GuessingGamesFirebase.playerState(
      payload.game,
      payload.players,
      payload.answers,
      session.playerId
    );
    if (!next.nickname) {
      clearSession();
      show("join");
      return;
    }
    render(next);
  }

  function onSecretQuestions(questions) {
    secretQuestions = Array.isArray(questions) ? questions : [];
    preloadFaces(secretQuestions);
    if (state && (state.phase === "question" || state.phase === "reveal")) {
      render(state);
    }
  }

  async function preloadQuestionBank() {
    try {
      const response = await fetch(roundInfo.questionsFile, { cache: "force-cache" });
      if (!response.ok) return;
      const questions = await response.json();
      if (!Array.isArray(questions) || !questions.length) return;
      if (!secretQuestions.length) secretQuestions = questions;
      preloadFaces(questions);
    } catch (_error) {}
  }

  document.getElementById("joinForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const nickname = document.getElementById("nickname").value;
    document.getElementById("joinError").textContent = "Joining…";
    try {
      const result = await joinWithNickname(nickname);
      if (!result || !result.ok) {
        document.getElementById("joinError").textContent =
          (result && result.error) || "Could not join.";
        return;
      }
      document.getElementById("joinError").textContent = "";
    } catch (error) {
      document.getElementById("joinError").textContent = GuessingGamesFirebase.friendlyError(error);
    }
  });

  if (!roundInfo) {
    document.getElementById("joinError").textContent = "This round page is missing its round settings.";
    return;
  }

  document.title = `Join Round ${roundInfo.round} | Guessing Games Live`;
  document.getElementById("joinTitle").textContent = `Join Round ${roundInfo.round}: ${roundInfo.title}`;
  document.getElementById("joinSubtitle").textContent =
    "Pick a nickname and wait for the host to start the picture game.";

  const configError = GuessingGamesFirebase.configError();
  if (configError) {
    document.getElementById("joinError").textContent = configError;
    return;
  }

  preloadQuestionBank();
  clearSavedPlayerKeys();
  document.getElementById("nickname").value = "";

  GuessingGamesFirebase.init()
    .then(() => {
      playListen = GuessingGamesFirebase.listenPlay(onLiveUpdate);
      GuessingGamesFirebase.listenSecrets(onSecretQuestions);
      show("join");
    })
    .catch((error) => {
      document.getElementById("joinError").textContent = GuessingGamesFirebase.friendlyError(error);
    });
})();
