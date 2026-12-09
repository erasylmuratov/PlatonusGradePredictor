# Platonus Forecast

A Chrome extension that forecasts your final score (0–100) and letter grade for each subject on the Platonus *Gradebook of current progress* page, and highlights absences and risky marks. It learns from your past terms, simulates the rest of the term, and shows a likely range and fail probability for each subject. Everything runs in your browser. The extension only reads the page and never changes grades.

To install it, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose this folder. Run the tests with `node tests/run.js`.

## Screenshots

![Forecast panel on the gradebook page](screenshots/forecast-panel.png)

![Absences and risky marks highlighted in the table](screenshots/gradebook-highlights.png)

<img src="screenshots/popup.png" alt="Popup with settings" width="300">