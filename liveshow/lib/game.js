"use strict";

const crypto = require("crypto");
const { scoreAnswer, rankPlayers } = require("./scoring");

function sanitizeNickname(raw, maxLength) {
  return String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function prepareQuestion(entry) {
  const options = [...entry.options];
  const answer = options.findIndex((option) => option === entry.name);
  return {
    name: entry.name,
    image: entry.image || "",
    category: "Who is this?",
    question: "Who is this?",
    options,
    answer,
  };
}

class Game {
  constructor({ config, questions }) {
    this.config = config;
    this.bank = questions;
    this.reset();
  }

  reset() {
    this.phase = "lobby";
    this.players = new Map();
    this.questions = [];
    this.questionIndex = -1;
    this.current = null;
    this.answers = new Map();
    this.questionStartedAt = 0;
    this.questionEndsAt = 0;
    this.timer = null;
    this.lastReveal = null;
    this.answerLit = false;
  }

  get totalQuestions() {
    return this.config.questionCount || 10;
  }

  get limitMs() {
    return this.config.questionTimeSeconds * 1000;
  }

  connectedPlayers() {
    return [...this.players.values()].filter((player) => player.connected);
  }

  playerList() {
    return rankPlayers([...this.players.values()]).map((player, index) => ({
      id: player.id,
      nickname: player.nickname,
      score: player.score,
      connected: player.connected,
      rank: index + 1,
      lastPoints: player.lastPoints,
      lastCorrect: player.lastCorrect,
    }));
  }

  leaderboard(limit = 10) {
    return this.playerList().slice(0, limit);
  }

  roundNumber() {
    if (this.questionIndex < 0) return 0;
    return 1;
  }

  questionInRound() {
    if (this.questionIndex < 0) return 0;
    return this.questionIndex + 1;
  }

  addPlayer(nickname) {
    const clean = sanitizeNickname(nickname, this.config.maxNicknameLength);
    if (!clean) {
      return { ok: false, error: "Enter a nickname." };
    }
    if (this.phase !== "lobby") {
      return { ok: false, error: "The game has already started." };
    }
    const taken = [...this.players.values()].some(
      (player) => player.nickname.toLowerCase() === clean.toLowerCase()
    );
    if (taken) {
      return { ok: false, error: "That nickname is already taken." };
    }

    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(16).toString("hex"),
      nickname: clean,
      score: 0,
      connected: true,
      lastPoints: 0,
      lastCorrect: null,
    };
    this.players.set(player.id, player);
    return { ok: true, player };
  }

  rejoinPlayer(playerId, token) {
    const player = this.players.get(playerId);
    if (!player || player.token !== token) {
      return { ok: false, error: "Could not rejoin." };
    }
    player.connected = true;
    return { ok: true, player };
  }

  markDisconnected(playerId) {
    const player = this.players.get(playerId);
    if (player) player.connected = false;
  }

  start() {
    if (this.phase !== "lobby") {
      return { ok: false, error: "The game is already running." };
    }
    if (this.connectedPlayers().length === 0) {
      return { ok: false, error: "Wait for at least one player to join." };
    }
    if (this.bank.length < this.totalQuestions) {
      return {
        ok: false,
        error: `Need at least ${this.totalQuestions} people in questions.json.`,
      };
    }

    this.questions = this.bank.slice(0, this.totalQuestions).map(prepareQuestion);
    this.questionIndex = -1;
    return this.nextQuestion();
  }

  nextQuestion() {
    this.clearTimer();
    this.questionIndex += 1;
    if (this.questionIndex >= this.questions.length) {
      this.phase = "finished";
      this.current = null;
      this.lastReveal = null;
      return { ok: true };
    }

    this.phase = "question";
    this.current = this.questions[this.questionIndex];
    this.answers = new Map();
    this.lastReveal = null;
    this.answerLit = false;
    for (const player of this.players.values()) {
      player.lastPoints = 0;
      player.lastCorrect = null;
    }
    this.questionStartedAt = Date.now();
    this.questionEndsAt = this.questionStartedAt + this.limitMs;
    return { ok: true };
  }

  submitAnswer(playerId, choiceIndex) {
    if (this.phase !== "question" || !this.current) {
      return { ok: false, error: "No question is open." };
    }
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: "Unknown player." };
    if (this.answers.has(playerId)) {
      return { ok: false, error: "Answer already locked in." };
    }

    const choice = Number(choiceIndex);
    if (!Number.isInteger(choice) || choice < 0 || choice > 3) {
      return { ok: false, error: "Pick one of the four answers." };
    }

    const now = Date.now();
    if (now > this.questionEndsAt) {
      return { ok: false, error: "Time is up." };
    }

    this.answers.set(playerId, {
      choice,
      elapsedMs: now - this.questionStartedAt,
    });
    return { ok: true, answered: this.answers.size };
  }

  allConnectedAnswered() {
    const connected = this.connectedPlayers();
    if (connected.length === 0) return false;
    return connected.every((player) => this.answers.has(player.id));
  }

  reveal() {
    if (this.phase !== "question" || !this.current) {
      return { ok: false, error: "Nothing to reveal." };
    }
    this.clearTimer();
    this.phase = "reveal";

    const tallies = [0, 0, 0, 0];
    for (const player of this.players.values()) {
      const submitted = this.answers.get(player.id);
      const correct = Boolean(submitted) && submitted.choice === this.current.answer;
      const points = submitted
        ? scoreAnswer({
            correct,
            elapsedMs: submitted.elapsedMs,
            limitMs: this.limitMs,
            maxPoints: this.config.maxPoints,
            minCorrectPoints: this.config.minCorrectPoints,
          })
        : 0;
      if (submitted) tallies[submitted.choice] += 1;
      player.score += points;
      player.lastPoints = points;
      player.lastCorrect = correct;
    }

    this.lastReveal = {
      answer: this.current.answer,
      correctText: this.current.options[this.current.answer],
      tallies,
      answered: this.answers.size,
    };
    this.answerLit = false;
    return { ok: true };
  }

  showCorrectAnswer() {
    if (this.phase !== "reveal" || !this.current) {
      return { ok: false, error: "Show the votes first." };
    }
    this.answerLit = true;
    return { ok: true };
  }

  continueFromReveal() {
    if (this.phase !== "reveal") {
      return { ok: false, error: "Reveal the answer first." };
    }
    if (!this.answerLit) {
      return { ok: false, error: "Light the correct answer first." };
    }
    const lastQuestion = this.questionIndex + 1 >= this.questions.length;
    if (lastQuestion) {
      this.phase = "finished";
      this.current = null;
      return { ok: true };
    }
    return this.nextQuestion();
  }

  showLeaderboard() {
    if (this.phase !== "reveal") {
      return { ok: false, error: "Finish the question first." };
    }
    if (!this.answerLit) {
      return { ok: false, error: "Light the correct answer first." };
    }
    this.phase = "leaderboard";
    return { ok: true };
  }

  continueFromLeaderboard() {
    if (this.phase !== "leaderboard") {
      return { ok: false, error: "Not on a leaderboard." };
    }
    return this.nextQuestion();
  }

  playAgain() {
    this.clearTimer();
    const kept = [...this.players.values()].map((player) => ({
      ...player,
      score: 0,
      lastPoints: 0,
      lastCorrect: null,
    }));
    this.reset();
    for (const player of kept) {
      this.players.set(player.id, player);
    }
    return { ok: true };
  }

  clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  hostState() {
    return {
      phase: this.phase,
      playerCount: this.connectedPlayers().length,
      joinedCount: this.players.size,
      players: this.playerList(),
      leaderboard: this.leaderboard(10),
      questionNumber: Math.max(0, this.questionIndex + 1),
      totalQuestions: this.totalQuestions,
      questionTimeSeconds: this.config.questionTimeSeconds,
      endsAt: this.phase === "question" ? this.questionEndsAt : null,
      answeredCount: this.answers.size,
      question: this.current
        ? {
            category: this.current.category,
            text: this.current.question,
            image: this.current.image,
            name: this.phase === "reveal" && this.answerLit ? this.current.name : null,
            options: this.current.options,
            answer: this.phase === "reveal" && this.answerLit ? this.current.answer : null,
          }
        : null,
      reveal: this.phase === "reveal" || this.phase === "leaderboard" || this.phase === "finished"
        ? this.lastReveal
        : null,
    };
  }

  playerState(playerId) {
    const player = this.players.get(playerId);
    const submitted = player ? this.answers.get(playerId) : null;
    return {
      phase: this.phase,
      nickname: player ? player.nickname : null,
      score: player ? player.score : 0,
      rank: player
        ? this.playerList().find((entry) => entry.id === playerId)?.rank || null
        : null,
      lastPoints: player ? player.lastPoints : 0,
      lastCorrect: player ? player.lastCorrect : null,
      playerCount: this.connectedPlayers().length,
      questionNumber: Math.max(0, this.questionIndex + 1),
      totalQuestions: this.totalQuestions,
      questionTimeSeconds: this.config.questionTimeSeconds,
      endsAt: this.phase === "question" ? this.questionEndsAt : null,
      answered: Boolean(submitted),
      selected: submitted ? submitted.choice : null,
      options:
        this.current && (this.phase === "question" || this.phase === "reveal")
          ? this.current.options
          : null,
      category: this.current ? this.current.category : null,
      correctIndex:
        this.phase === "reveal" && this.answerLit && this.current ? this.current.answer : null,
      correctName:
        this.phase === "reveal" && this.answerLit && this.current ? this.current.name : null,
      leaderboard:
        this.phase === "leaderboard" || this.phase === "finished"
          ? this.leaderboard(10)
          : null,
    };
  }
}

module.exports = { Game, sanitizeNickname };
