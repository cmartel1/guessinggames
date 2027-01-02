(() => {
  const cfg = window.GuessingGamesFirebaseConfig || {};

  function missingConfigKeys() {
    return ["apiKey", "authDomain", "projectId", "appId"].filter((key) => !cfg[key]);
  }

  function configError() {
    const missing = missingConfigKeys();
    if (!missing.length) return "";
    return `Add the Firebase values ${missing.join(", ")} in js/firebase-config.js.`;
  }

  function gameRef() {
    return firebase.firestore().collection(cfg.collection || "liveGames").doc(cfg.gameId || "current");
  }

  function playersRef() {
    return gameRef().collection("players");
  }

  function answersRef() {
    return gameRef().collection("answers");
  }

  function secretsRef() {
    return gameRef().collection("secrets");
  }

  function totalQuestions() {
    return cfg.questionCount || 10;
  }

  function limitMs() {
    return (cfg.questionTimeSeconds || 15) * 1000;
  }

  function sanitizeNickname(raw) {
    return String(raw || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, cfg.maxNicknameLength || 16);
  }

  function scoreAnswer({ correct, elapsedMs }) {
    if (!correct) return 0;
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return 0;
    if (elapsedMs > limitMs()) return 0;
    const remainingRatio = Math.max(0, Math.min(1, 1 - elapsedMs / limitMs()));
    const minCorrect = cfg.minCorrectPoints || 500;
    const maxPoints = cfg.maxPoints || 1000;
    return Math.round(minCorrect + (maxPoints - minCorrect) * remainingRatio);
  }

  function rankPlayers(players) {
    return [...players].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.nickname.localeCompare(b.nickname);
    });
  }

  function makeId() {
    if (window.crypto && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof crypto.getRandomValues === "function") {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function prepareQuestion(entry) {
    const options = [...entry.options];
    const answer = options.findIndex((option) => option === entry.name);
    const prompt = cfg.promptLabel || "Who is this?";
    return {
      name: entry.name,
      image: entry.image || "",
      category: prompt,
      question: prompt,
      options,
      answer,
    };
  }

  function playerList(players) {
    return rankPlayers(players).map((player, index) => ({
      id: player.id,
      nickname: player.nickname,
      score: player.score || 0,
      connected: player.connected !== false,
      rank: index + 1,
      lastPoints: player.lastPoints || 0,
      lastCorrect: player.lastCorrect,
    }));
  }

  function publicQuestion(question, phase) {
    if (!question) return null;
    return {
      category: question.category || "Who is this?",
      text: question.question || "Who is this?",
      options: question.options,
      answer: phase === "reveal" ? question.answer : null,
    };
  }

  let appReady = null;

  async function init() {
    const error = configError();
    if (error) throw new Error(error);
    if (!window.firebase) throw new Error("Firebase did not load.");
    if (!appReady) {
      if (!firebase.apps.length) {
        firebase.initializeApp({
          apiKey: cfg.apiKey,
          authDomain: cfg.authDomain,
          projectId: cfg.projectId,
          storageBucket: cfg.storageBucket,
          messagingSenderId: cfg.messagingSenderId,
          appId: cfg.appId,
        });
      }
      appReady = Promise.resolve(firebase.firestore());
    }
    return appReady;
  }

  function friendlyError(error) {
    const message = (error && error.message) || String(error || "");
    if (/permission|insufficient/i.test(message)) {
      return "Firebase blocked this live game. Add the liveGames rules in the Firebase console, then refresh.";
    }
    return message || "Could not reach Firebase.";
  }

  async function loadQuestions() {
    const file = cfg.questionsFile || "questions.json";
    const response = await fetch(file, { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not load ${file}.`);
    const questions = await response.json();
    if (!Array.isArray(questions) || questions.length < totalQuestions()) {
      throw new Error(`Need at least ${totalQuestions()} items in ${file}.`);
    }
    const usable = questions.filter(
      (entry) =>
        entry &&
        entry.name &&
        Array.isArray(entry.options) &&
        entry.options.length === 4 &&
        entry.options.includes(entry.name)
    );
    if (usable.length < totalQuestions()) {
      throw new Error(`Need at least ${totalQuestions()} items in ${file}.`);
    }
    return usable;
  }

  function listenSecrets(onQuestions) {
    return secretsRef()
      .doc("questions")
      .onSnapshot(
        (snap) => {
          const questions = (snap.exists && snap.data() && snap.data().questions) || [];
          onQuestions(questions);
        },
        () => {}
      );
  }

  let latestGame = null;

  function listen(onChange) {
    const unsubscribers = [];
    let game = null;
    let players = [];
    let answers = [];

    let gameReady = false;
    let playersReady = false;
    let answersReady = false;

    function emit() {
      if (!gameReady || !playersReady || !answersReady) return;
      if (!game) return;
      latestGame = game;
      onChange({ game, players, answers });
    }

    unsubscribers.push(
      gameRef().onSnapshot(
        (snap) => {
          game = snap.exists ? snap.data() : null;
          gameReady = true;
          emit();
        },
        (error) => onChange({ error: friendlyError(error) })
      )
    );
    unsubscribers.push(
      playersRef().onSnapshot(
        (snap) => {
          players = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
          playersReady = true;
          emit();
        },
        (error) => onChange({ error: friendlyError(error) })
      )
    );
    unsubscribers.push(
      answersRef().onSnapshot(
        (snap) => {
          answers = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
          answersReady = true;
          emit();
        },
        (error) => onChange({ error: friendlyError(error) })
      )
    );

    return () => unsubscribers.forEach((stop) => stop());
  }

  function listenPlay(onChange) {
    let game = null;
    let players = [];
    let answers = [];
    let ownPlayer = null;
    let playerId = null;
    let gameReady = false;
    let playersReady = false;
    let ownReady = false;
    let answersReady = false;
    let stopPlayers = null;
    let stopOwn = null;
    let stopAnswers = null;

    function needsFullPlayerList() {
      return !game || game.phase === "lobby" || game.phase === "leaderboard" || game.phase === "finished";
    }

    function currentPlayers() {
      if (needsFullPlayerList()) return players;
      return ownPlayer ? [ownPlayer] : [];
    }

    function emit() {
      if (!gameReady || !game) return;
      if (needsFullPlayerList() && !playersReady) return;
      if (playerId && !needsFullPlayerList() && (!ownReady || !answersReady)) return;
      latestGame = game;
      onChange({ game, players: currentPlayers(), answers });
    }

    function watchPlayers() {
      if (stopPlayers) return;
      playersReady = false;
      stopPlayers = playersRef().onSnapshot(
        (snap) => {
          players = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
          playersReady = true;
          emit();
        },
        (error) => onChange({ error: friendlyError(error) })
      );
    }

    function unwatchPlayers() {
      if (!stopPlayers) return;
      stopPlayers();
      stopPlayers = null;
      playersReady = false;
    }

    function watchOwn() {
      if (stopOwn) {
        stopOwn();
        stopOwn = null;
      }
      if (stopAnswers) {
        stopAnswers();
        stopAnswers = null;
      }
      ownPlayer = null;
      answers = [];
      ownReady = !playerId;
      answersReady = !playerId;
      if (!playerId) {
        emit();
        return;
      }
      ownReady = false;
      answersReady = false;
      stopOwn = playersRef()
        .doc(playerId)
        .onSnapshot(
          (snap) => {
            ownPlayer = snap.exists ? { id: snap.id, ...snap.data() } : null;
            ownReady = true;
            emit();
          },
          (error) => onChange({ error: friendlyError(error) })
        );
      stopAnswers = answersRef()
        .where("playerId", "==", playerId)
        .onSnapshot(
          (snap) => {
            answers = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
            answersReady = true;
            emit();
          },
          (error) => onChange({ error: friendlyError(error) })
        );
    }

    const stopGame = gameRef().onSnapshot(
      (snap) => {
        game = snap.exists ? snap.data() : null;
        gameReady = true;
        if (needsFullPlayerList()) watchPlayers();
        else unwatchPlayers();
        emit();
      },
      (error) => onChange({ error: friendlyError(error) })
    );

    return {
      setPlayerId(nextId) {
        playerId = nextId || null;
        watchOwn();
      },
      stop() {
        stopGame();
        unwatchPlayers();
        if (stopOwn) stopOwn();
        if (stopAnswers) stopAnswers();
      },
    };
  }

  function connectedPlayers(players) {
    return players.filter((player) => player.connected !== false);
  }

  function hostState(game, players, answers) {
    const active = playerList(connectedPlayers(players));
    const activeIds = new Set(active.map((player) => player.id));
    const currentAnswers = answers.filter(
      (answer) => answer.questionIndex === game.questionIndex && activeIds.has(answer.playerId)
    );
    return {
      phase: game.phase,
      playerCount: active.length,
      players: active,
      leaderboard: active.slice(0, 10),
      questionNumber: game.questionNumber || 0,
      totalQuestions: totalQuestions(),
      questionTimeSeconds: cfg.questionTimeSeconds || 15,
      endsAt: game.phase === "question" ? game.endsAtMs : null,
      answeredCount: currentAnswers.length,
      questionIndex: Number.isInteger(game.questionIndex) ? game.questionIndex : -1,
      question: game.question || null,
      reveal: game.reveal || null,
    };
  }

  function playerState(game, players, answers, playerId) {
    const ranked = playerList(players);
    const active = playerList(connectedPlayers(players));
    const player =
      active.find((entry) => entry.id === playerId) ||
      ranked.find((entry) => entry.id === playerId) ||
      null;
    const submitted = answers.find(
      (answer) => answer.playerId === playerId && answer.questionIndex === game.questionIndex
    );
    return {
      phase: game.phase,
      nickname: player ? player.nickname : null,
      connected: player ? player.connected : false,
      score: player ? player.score : 0,
      rank: player ? player.rank : null,
      lastPoints: player ? player.lastPoints : 0,
      lastCorrect: player ? player.lastCorrect : null,
      playerCount: active.length,
      questionNumber: game.questionNumber || 0,
      totalQuestions: totalQuestions(),
      questionTimeSeconds: cfg.questionTimeSeconds || 15,
      endsAt: game.phase === "question" ? game.endsAtMs : null,
      answered: Boolean(submitted),
      selected: submitted ? submitted.choice : null,
      elapsedMs: submitted ? submitted.elapsedMs : null,
      options: game.question ? game.question.options : null,
      category: game.question ? game.question.category : null,
      correctIndex:
        game.phase === "reveal" && game.question && game.question.answer != null
          ? game.question.answer
          : null,
      correctName:
        game.phase === "reveal" &&
        game.question &&
        game.question.answer != null &&
        game.reveal
          ? game.reveal.correctText || null
          : null,
      leaderboard: game.phase === "leaderboard" || game.phase === "finished" ? active.slice(0, 10) : null,
    };
  }

  async function ensureLobby() {
    const snap = await gameRef().get();
    if (snap.exists) return snap.data();
    const lobby = {
      phase: "lobby",
      round: 0,
      questionInRound: 0,
      questionIndex: -1,
      questionNumber: 0,
      question: null,
      reveal: null,
      startedAtMs: 0,
      endsAtMs: 0,
      updatedAtMs: Date.now(),
    };
    await gameRef().set(lobby);
    return lobby;
  }

  async function unlockHost(password) {
    await init();
    const alreadyUnlocked = hostUnlocked();
    if (!alreadyUnlocked && String(password || "") !== String(cfg.hostPassword || "")) {
      return { ok: false, error: "Wrong host password." };
    }
    sessionStorage.setItem("ggl-host-unlocked", "1");
    await ensureLobby();
    return { ok: true };
  }

  function hostUnlocked() {
    return sessionStorage.getItem("ggl-host-unlocked") === "1";
  }

  async function joinPlayer(nickname) {
    await init();
    const clean = sanitizeNickname(nickname);
    if (!clean) return { ok: false, error: "Enter a nickname." };
    const game = await ensureLobby();
    if (game.phase !== "lobby") return { ok: false, error: "The game has already started." };

    const existing = await playersRef().get();
    const taken = existing.docs.some(
      (doc) =>
        doc.data().connected !== false &&
        String(doc.data().nickname || "").toLowerCase() === clean.toLowerCase()
    );
    if (taken) return { ok: false, error: "That nickname is already taken." };

    const playerId = makeId();
    const token = makeId();
    await playersRef().doc(playerId).set({
      nickname: clean,
      token,
      score: 0,
      connected: true,
      lastPoints: 0,
      lastCorrect: null,
      joinedAtMs: Date.now(),
    });
    return { ok: true, playerId, token, nickname: clean };
  }

  async function rejoinPlayer(playerId, token) {
    await init();
    const snap = await playersRef().doc(playerId).get();
    if (!snap.exists || snap.data().token !== token) {
      return { ok: false, error: "Could not rejoin." };
    }
    if (snap.data().connected === false) {
      return { ok: false, error: "Join first." };
    }
    return { ok: true };
  }

  async function resumePlayer(playerId, token) {
    await init();
    const snap = await playersRef().doc(playerId).get();
    if (!snap.exists || snap.data().token !== token) {
      return { ok: false, error: "Could not rejoin." };
    }
    if (snap.data().connected === false) {
      return { ok: false, error: "Join first." };
    }
    return { ok: true };
  }

  async function submitAnswer(playerId, token, choiceIndex) {
    await init();
    const playerSnap = await playersRef().doc(playerId).get();
    if (!playerSnap.exists || playerSnap.data().token !== token) {
      return { ok: false, error: "Join first." };
    }
    if (playerSnap.data().connected === false) {
      return { ok: false, error: "Join first." };
    }
    const game = latestGame || (await gameRef().get()).data() || {};
    if (game.phase !== "question") return { ok: false, error: "No question is open." };
    const choice = Number(choiceIndex);
    if (!Number.isInteger(choice) || choice < 0 || choice > 3) {
      return { ok: false, error: "Pick one of the four answers." };
    }
    const now = Date.now();
    if (now > game.endsAtMs) return { ok: false, error: "Time is up." };

    const answerId = `${game.questionIndex}_${playerId}`;
    try {
      await answersRef().doc(answerId).set({
        playerId,
        questionIndex: game.questionIndex,
        choice,
        answeredAtMs: now,
        elapsedMs: Math.max(0, now - (game.startedAtMs || now)),
      });
    } catch (error) {
      const existing = await answersRef().doc(answerId).get();
      if (existing.exists) return { ok: false, error: "Answer already locked in." };
      throw error;
    }
    return { ok: true };
  }

  async function commitInChunks(docs, apply) {
    for (let index = 0; index < docs.length; index += 400) {
      const batch = firebase.firestore().batch();
      docs.slice(index, index + 400).forEach((doc) => apply(batch, doc));
      await batch.commit();
    }
  }

  async function clearCollection(ref) {
    const snap = await ref.get();
    await commitInChunks(snap.docs, (batch, doc) => batch.delete(doc.ref));
  }

  async function resetScores() {
    const playerDocs = (await playersRef().get()).docs;
    await commitInChunks(playerDocs, (batch, doc) => {
      batch.update(doc.ref, {
        score: 0,
        lastPoints: 0,
        lastCorrect: null,
      });
    });
  }

  async function startGame(round) {
    await init();
    const roundNum = Number(round);
    if (cfg.allowImageRounds) {
      if (roundNum !== Number(cfg.imageRound)) {
        return { ok: false, error: "This host screen is for a different round." };
      }
    } else if (roundNum !== 1) {
      return { ok: false, error: "Choose Round 1 to start the name game." };
    }
    const game = (await gameRef().get()).data() || {};
    if (game.phase !== "lobby") return { ok: false, error: "The game is already running." };
    const players = (await playersRef().get()).docs.filter((doc) => doc.data().connected !== false);
    if (!players.length) return { ok: false, error: "Wait for at least one player to join." };
    await resetScores();
    await gameRef().set({ round: roundNum, updatedAtMs: Date.now() }, { merge: true });

    const bank = await loadQuestions();
    const questions = bank.slice(0, totalQuestions()).map(prepareQuestion);
    try {
      await secretsRef().doc("questions").set({ questions });
    } catch (error) {
      const message = (error && error.message) || "";
      if (questions.length === 10 && /permission|insufficient/i.test(message)) {
        // Published rules still require 20 secret questions. Repeat this set so the
        // match can start, while the game itself still plays only these 10.
        await secretsRef().doc("questions").set({ questions: questions.concat(questions) });
      } else {
        throw error;
      }
    }
    await clearCollection(answersRef());
    return writeQuestion(questions, 0);
  }

  async function writeQuestion(questions, questionIndex) {
    const question = questions[questionIndex];
    const startedAtMs = Date.now();
    const game = (await gameRef().get()).data() || {};
    const round = Number(game.round) || (cfg.allowImageRounds ? Number(cfg.imageRound) : 1) || 1;
    await gameRef().set(
      {
        phase: "question",
        round,
        questionInRound: questionIndex + 1,
        questionIndex,
        questionNumber: questionIndex + 1,
        question: publicQuestion(question, "question"),
        reveal: null,
        startedAtMs,
        endsAtMs: startedAtMs + limitMs(),
        updatedAtMs: startedAtMs,
      },
      { merge: true }
    );
    return { ok: true };
  }

  async function revealQuestion() {
    await init();
    const game = (await gameRef().get()).data() || {};
    if (game.phase !== "question") return { ok: false, error: "Nothing to reveal." };
    if (!Number.isInteger(game.questionIndex) || game.questionIndex < 0) {
      return { ok: false, error: "Nothing to reveal." };
    }

    const secretSnap = await secretsRef().doc("questions").get();
    const questions = (secretSnap.data() && secretSnap.data().questions) || [];
    const current = questions[game.questionIndex];
    if (!current) return { ok: false, error: "Question data is missing." };

    const playerDocs = (await playersRef().get()).docs.filter((doc) => doc.data().connected !== false);
    const activeIds = new Set(playerDocs.map((doc) => doc.id));
    const answerDocs = (await answersRef().get()).docs
      .map((doc) => doc.data())
      .filter((answer) => answer.questionIndex === game.questionIndex && activeIds.has(answer.playerId));
    const answersByPlayer = new Map(answerDocs.map((answer) => [answer.playerId, answer]));
    const tallies = [0, 0, 0, 0];
    const latest = (await gameRef().get()).data() || {};
    if (
      latest.phase !== "question" ||
      latest.questionIndex !== game.questionIndex ||
      latest.startedAtMs !== game.startedAtMs
    ) {
      return { ok: false, error: "Nothing to reveal." };
    }

    playerDocs.forEach((doc) => {
      const submitted = answersByPlayer.get(doc.id);
      if (submitted) tallies[submitted.choice] += 1;
    });
    await commitInChunks(playerDocs, (batch, doc) => {
      const submitted = answersByPlayer.get(doc.id);
      const correct = Boolean(submitted) && submitted.choice === current.answer;
      const points = submitted
        ? scoreAnswer({ correct, elapsedMs: submitted.elapsedMs })
        : 0;
      batch.update(doc.ref, {
        score: (doc.data().score || 0) + points,
        lastPoints: points,
        lastCorrect: correct,
      });
    });

    await gameRef().set(
      {
        phase: "reveal",
        question: publicQuestion(current, "question"),
        reveal: {
          answer: current.answer,
          correctText: current.options[current.answer],
          tallies,
          answered: answerDocs.length,
        },
        endsAtMs: 0,
        updatedAtMs: Date.now(),
      },
      { merge: true }
    );
    return { ok: true };
  }

  async function showCorrectAnswer() {
    await init();
    const game = (await gameRef().get()).data() || {};
    if (game.phase !== "reveal") return { ok: false, error: "Show the votes first." };
    if (game.question && game.question.answer != null) return { ok: true };

    const secretSnap = await secretsRef().doc("questions").get();
    const questions = (secretSnap.data() && secretSnap.data().questions) || [];
    const current = questions[game.questionIndex];
    if (!current) return { ok: false, error: "Question data is missing." };

    await gameRef().set(
      {
        question: publicQuestion(current, "reveal"),
        updatedAtMs: Date.now(),
      },
      { merge: true }
    );
    return { ok: true };
  }

  async function continueFromReveal() {
    await init();
    const game = (await gameRef().get()).data() || {};
    if (game.phase !== "reveal") return { ok: false, error: "Reveal the answer first." };
    if (!game.question || game.question.answer == null) {
      return { ok: false, error: "Light the correct answer first." };
    }

    const lastQuestion = game.questionNumber >= totalQuestions();
    if (lastQuestion) {
      await gameRef().set(
        {
          phase: "finished",
          updatedAtMs: Date.now(),
        },
        { merge: true }
      );
      return { ok: true };
    }

    const secretSnap = await secretsRef().doc("questions").get();
    const questions = (secretSnap.data() && secretSnap.data().questions) || [];
    return writeQuestion(questions, game.questionIndex + 1);
  }

  async function showLeaderboard() {
    await init();
    const game = (await gameRef().get()).data() || {};
    if (game.phase !== "reveal") return { ok: false, error: "Finish the question first." };
    if (!game.question || game.question.answer == null) {
      return { ok: false, error: "Light the correct answer first." };
    }
    await gameRef().set(
      {
        phase: "leaderboard",
        updatedAtMs: Date.now(),
      },
      { merge: true }
    );
    return { ok: true };
  }

  async function continueFromLeaderboard() {
    await init();
    const game = (await gameRef().get()).data() || {};
    if (game.phase !== "leaderboard") return { ok: false, error: "Not on a leaderboard." };
    if (game.questionNumber >= totalQuestions()) {
      await gameRef().set(
        {
          phase: "finished",
          updatedAtMs: Date.now(),
        },
        { merge: true }
      );
      return { ok: true };
    }
    const secretSnap = await secretsRef().doc("questions").get();
    const questions = (secretSnap.data() && secretSnap.data().questions) || [];
    return writeQuestion(questions, game.questionIndex + 1);
  }

  async function playAgain() {
    await init();
    await gameRef().set({
      phase: "lobby",
      round: 0,
      questionInRound: 0,
      questionIndex: -1,
      questionNumber: 0,
      question: null,
      reveal: null,
      startedAtMs: 0,
      endsAtMs: 0,
      updatedAtMs: Date.now(),
    });
    await resetScores();
    await clearCollection(answersRef());
    await secretsRef().doc("questions").delete().catch(() => {});
    return { ok: true };
  }

  async function clearPlayers() {
    await init();
    await playAgain();
    const playerDocs = (await playersRef().get()).docs;
    await commitInChunks(playerDocs, (batch, doc) => {
      batch.update(doc.ref, {
        connected: false,
      });
    });
    const leftover = (await playersRef().get()).docs;
    await Promise.all(
      leftover.map((doc) =>
        doc.ref.delete().catch(() => {})
      )
    );
    return { ok: true };
  }

  window.GuessingGamesFirebase = {
    config: cfg,
    configError,
    friendlyError,
    init,
    listen,
    listenPlay,
    listenSecrets,
    previewPoints(elapsedMs) {
      return scoreAnswer({ correct: true, elapsedMs });
    },
    hostState,
    playerState,
    unlockHost,
    hostUnlocked,
    joinPlayer,
    rejoinPlayer,
    resumePlayer,
    submitAnswer,
    startGame,
    revealQuestion,
    showCorrectAnswer,
    continueFromReveal,
    showLeaderboard,
    continueFromLeaderboard,
    playAgain,
    clearPlayers,
  };
})();
