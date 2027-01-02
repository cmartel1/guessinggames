# Guessing Games Live

A Kahoot-style live guessing game. The host runs the show on a large screen. Players join on their phones, guess the person in the photo, and score more points for faster correct answers.

The live show lives in the `liveshow` folder:

- `liveshow/liveshow.html` — show home
- `liveshow/host.html` — host screen
- `liveshow/play.html` — player join
- `liveshow/category.html` — main categories
- `liveshow/categoryselector.html` — category selector
- `liveshow/categories/` — group-guess boards

`index.html` is the existing GuessingGames.com home page and is not part of this live game. Old root URLs such as `host.html` and `play.html` redirect into the `liveshow` folder.

## Run it locally in VS Code

Open the `guessinggames` folder in VS Code. The workspace task starts the live game server automatically. If VS Code asks to allow automatic tasks, choose Allow.

Then open the show home from the game server, for example `http://localhost:3001/liveshow/liveshow.html`. Port `3000` may already be a different local server.

- Show home: `liveshow/liveshow.html`
- Host screen: `liveshow/host.html`
- Player join: `liveshow/play.html`

The local host password is `host`.

GitHub Pages can host `host.html` and `play.html`. Those pages sync the lobby, questions, answers, scoring, and leaderboard through Firebase Firestore.

If port `3000` is already taken, the server uses `3001` or `3002`.

## Host password

The host screen unlocks with the `hostPassword` value in `liveshow/js/firebase-config.js`. The current value is `host`.

## Firebase

The live game uses the existing GuessingGames.com Firebase project. All keys live in `liveshow/js/firebase-config.js`.

In the Firebase console for project `guessinggames`:

1. Open Firestore Database.
2. Add the `liveGames` matches from `firestore.live-games.rules` to the existing rules. Keep the rules for the other site collections.
3. Publish the rules.

Players do not need accounts. They join with a nickname.

## How phones join

1. Open `liveshow/host.html` on guessinggames.com, or open the local copy of that file through a static server.
2. Unlock the host screen with the host password.
3. The lobby shows a QR code and a join link for `play.html` on the same site.
4. Players scan the QR code, or open the join link, then enter a nickname. They can join from any network that can open the site.
5. When at least one player is in, the host taps **Start game**.

## How a game works

- 10 questions in one game.
- The host screen shows a photo of a person. Each phone shows four name buttons.
- Players have 15 seconds. A faster correct answer scores more points (up to 1000). Wrong or late answers score 0.
- After a player taps a name, that choice turns blue and locks in.
- After the timer, the host screen shows the audience vote percentage for each name.
- The host then taps **Show correct answer** to light the correct name green.
- After each question, the host can open **Leaderboard** or go to the next question.

## Edit the faces

Faces live in `questions.json`. Each item needs a name, four name options that include the correct name, and an image path when the photo is already on this site:

```json
{
  "name": "Savvy",
  "image": "images/savvy.jpg",
  "options": ["Sarah", "Savvy", "Sofie", "Sunny"],
  "answer": 1
}
```

Keep 10 people in the file. The game plays those 10 in order. If `image` is empty, the host screen says the photo is not uploaded yet.
