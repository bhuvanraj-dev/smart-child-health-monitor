# FCM web push test setup

1. Fill in the Firebase web app values in `app/firebase-config.js` and set
   `VAPID_KEY` to the web push certificate key from your Firebase project.
2. From the repository root, run:

   ```sh
   cd app && python -m http.server 8000
   ```

3. Open http://localhost:8000 in Chrome and allow notifications.
4. Copy the displayed registration token.
5. In the Firebase console, send a test message to that token with a title and
   body while the page is open in a background tab.
