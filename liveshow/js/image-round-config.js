(() => {
  const rounds = {
    2: {
      round: 2,
      title: "Superheroes",
      gameId: "current",
      questionsFile: "rounds/superheroes.json",
      playPage: "round2-play.html",
      promptLabel: "What is this?",
    },
    3: {
      round: 3,
      title: "Board Games",
      gameId: "current",
      questionsFile: "rounds/boardgames.json",
      playPage: "round3-play.html",
      promptLabel: "What is this?",
    },
    4: {
      round: 4,
      title: "Fast Food",
      gameId: "current",
      questionsFile: "rounds/fastfood.json",
      playPage: "round4-play.html",
      promptLabel: "What is this?",
    },
  };

  const round = Number(document.body && document.body.dataset.round);
  const selected = rounds[round];
  if (!selected || !window.GuessingGamesFirebaseConfig) return;

  window.GuessingGamesImageRound = selected;
  window.GuessingGamesFirebaseConfig.gameId = selected.gameId;
  window.GuessingGamesFirebaseConfig.questionsFile = selected.questionsFile;
  window.GuessingGamesFirebaseConfig.allowImageRounds = true;
  window.GuessingGamesFirebaseConfig.imageRound = selected.round;
  window.GuessingGamesFirebaseConfig.promptLabel = selected.promptLabel;
})();
