# Guessing Games Live

A Kahoot-style live guessing game. The host runs the show on a large screen. Players join on their phones, answer four-option trivia, and score more points for faster correct answers.

The host, player, and live home pages sit next to the other HTML files in this folder:

- `livegame.html` — live game home
- `host.html` — host screen
- `play.html` — player join

`index.html` is the existing GuessingGames.com home page and is not part of this live game.

## Run it locally in VS Code

Open the `guessinggames` folder in VS Code. The workspace task starts the live game server automatically. If VS Code asks to allow automatic tasks, choose Allow.

Then open the host screen from the game server, for example `http://localhost:3001/host.html`. Port `3000` may already be a different local server.

- Host screen: `host.html`
- Player join: `play.html`
- Live home: `livegame.html`

The local host password is `host`.

GitHub Pages and the static guessinggames.com site can show the HTML files, but they cannot run the live multiplayer server. Phones and the host screen need the local server that VS Code starts.

If port `3000` is already taken, the server uses `3001` or `3002`.

## Host password

Local VS Code use unlocks with `host`. To use a different password, set `ADMIN_PASSWORD` before the server starts.

## How phones join

1. Start the server on the same Wi-Fi network the phones will use.
2. Open the host screen and unlock it with the host password.
3. The lobby shows a QR code and a join link. Locally, the QR code uses this computer's local network address. When the app is published, the QR code uses the public site address so phones can open it.
4. Players scan the QR code, or open the join link, then enter a nickname.
5. When at least one player is in, the host taps **Start game**.

The QR code and join link use this Mac's Wi-Fi address and the port the game server is on, such as `http://192.168.1.5:3001/play.html`. Phones cannot use `localhost`, `127.0.0.1`, Live Server, or port `3000` when that port is only available on this Mac. The Mac and the phone must be on the same Wi-Fi. Refresh the host lobby if the address under the QR code is not the Wi-Fi address.

If a phone cannot open the QR link, confirm the phone is on the same network and that the computer firewall allows the game server port.

## How a game works

- 4 rounds, 5 questions each (20 questions).
- The host screen shows the question. Each phone shows four answer buttons.
- Players have 10 seconds. A faster correct answer scores more points (up to 1000). Wrong or late answers score 0.
- After every 5 questions, the host screen shows the top 10 by points.

## Edit the questions

Questions live in `questions.json`. Each item needs a category, question, four options, and the index of the correct answer (`0`–`3`):

```json
{
  "category": "Geography",
  "question": "What is the capital of France?",
  "options": ["Paris", "Lyon", "Marseille", "Nice"],
  "answer": 0
}
```

Keep at least 20 questions in the file. The game shuffles the bank and uses 20 questions per match.
