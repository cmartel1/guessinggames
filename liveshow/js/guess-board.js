(() => {
  const ANSWER = window.GUESS_BOARD_ANSWER || {
    name: "Placeholder",
    image: "placeholders/person.svg",
  };

  const contestants = [
    { id: "c1", name: "Contestant 1", cash: 0 },
    { id: "c2", name: "Contestant 2", cash: 0 },
    { id: "c3", name: "Contestant 3", cash: 0 },
  ];

  let turnId = null;
  let editingId = null;
  let side = null;

  const whoSection = document.getElementById("whoSection");
  const whoTitle = document.getElementById("whoTitle");
  const whoMystery = document.getElementById("whoMystery");
  const whoPhoto = document.getElementById("whoPhoto");
  const editBackdrop = document.getElementById("editBackdrop");

  function formatCash(amount) {
    const value = Number(amount) || 0;
    return "$" + value.toLocaleString("en-US");
  }

  function renderSide() {
    whoSection.classList.toggle("left-on", side === "left");
    whoSection.classList.toggle("right-on", side === "right");
    if (whoSection.classList.contains("celebrate")) return;
    whoMystery.textContent = side === "left" ? "Yes" : side === "right" ? "No" : "?";
  }

  function renderContestants() {
    const row = document.getElementById("contestantRow");
    row.innerHTML = "";
    contestants.forEach((contestant) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "contestant" + (contestant.id === turnId ? " turn" : "");
      card.dataset.id = contestant.id;
      card.innerHTML = `<div class="contestant-name"></div><div class="contestant-cash"></div>`;
      card.querySelector(".contestant-name").textContent = contestant.name;
      card.querySelector(".contestant-cash").textContent = formatCash(contestant.cash);
      card.addEventListener("click", () => {
        turnId = contestant.id;
        renderContestants();
      });
      card.addEventListener("dblclick", (event) => {
        event.preventDefault();
        openEditor(contestant.id);
      });
      row.appendChild(card);
    });
  }

  function openEditor(id) {
    const contestant = contestants.find((entry) => entry.id === id);
    if (!contestant) return;
    editingId = id;
    document.getElementById("editName").value = contestant.name;
    document.getElementById("editCash").value = String(contestant.cash);
    editBackdrop.classList.remove("hidden");
    document.getElementById("editName").focus();
  }

  function closeEditor() {
    editingId = null;
    editBackdrop.classList.add("hidden");
  }

  function revealAnswer() {
    whoSection.classList.add("celebrate");
    whoMystery.classList.add("hidden");
    whoPhoto.src = ANSWER.image;
    whoPhoto.alt = ANSWER.name;
    whoPhoto.classList.remove("hidden");
    whoTitle.textContent = ANSWER.name;
    whoTitle.classList.remove("hidden");
  }

  document.getElementById("whoLeft").addEventListener("click", () => {
    if (whoSection.classList.contains("celebrate")) return;
    side = side === "left" ? null : "left";
    renderSide();
  });

  document.getElementById("whoRight").addEventListener("click", () => {
    if (whoSection.classList.contains("celebrate")) return;
    side = side === "right" ? null : "right";
    renderSide();
  });

  document.getElementById("guessTab").addEventListener("click", revealAnswer);

  document.getElementById("editForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const contestant = contestants.find((entry) => entry.id === editingId);
    if (!contestant) return;
    const name = document.getElementById("editName").value.replace(/\s+/g, " ").trim();
    const cash = Number(String(document.getElementById("editCash").value).replace(/[^0-9.]/g, ""));
    if (!name) return;
    contestant.name = name.slice(0, 24);
    contestant.cash = Number.isFinite(cash) ? cash : 0;
    closeEditor();
    renderContestants();
  });

  document.getElementById("editCancel").addEventListener("click", closeEditor);
  editBackdrop.addEventListener("click", (event) => {
    if (event.target === editBackdrop) closeEditor();
  });

  document.getElementById("fullscreenBtn").addEventListener("click", async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch (_error) {}
  });

  renderContestants();
})();
