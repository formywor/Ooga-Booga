# MON-itor browser companion preview

This Chrome extension is required to start a MON-itor session. It lists tab titles and website hosts so the student can choose allowed tabs, then records active-tab changes in the selected Chrome window during the session. MON-itor’s page records the student-selected window or tab locally; the window option can show page switches in the video.

## AI-use setting

- **AI not allowed:** a maintained list of known AI chat hosts is blocked while the session runs. Existing AI tabs may need to be refreshed after installing or updating the extension. The block list is not exhaustive and is not tamper-proof.
- **AI needed:** only after the student explicitly checks the prompt-logging consent, the extension records submitted prompt text on the listed supported AI chat sites. Prompt text is stored in the local session and included in student-exported reports. It is not uploaded to Nebula. The extension does not scan the contents of unrelated websites.
- Pause stops tab and prompt monitoring. Stop removes the block rule and disables prompt capture.

Supported AI-site DOMs can change. Prompt capture may miss a submission or capture an incomplete prompt; students should review the report before sharing it.

## Data and limits

The website stores the recording, tab timeline, and any consented prompt log in this browser only. The extension records tab titles and hostnames in the Chrome window containing the MON-itor page; it does not capture full URLs or page contents. The screen video may show anything visible in the selected capture, including private tabs, so close private pages first. Camera video is not recorded or uploaded. If the student separately opts into face-presence checks, the page loads MediaPipe from jsDelivr and its model from Google Storage; images are processed on the device, while Google receives MediaPipe usage/performance metrics. Only changes in detected/not-detected status are added to the session log. The detector does not identify people or estimate gaze, and results can be wrong. The extension does not read cookies or passwords. It does not see other browsers, profiles, apps, or devices. The student reference ID is local to this browser and is only a label for reports the student chooses to share; it is not a login or a teacher lookup key. The extension and page are client-side software, not tamper-proof evidence that AI was or was not used.

## Install the preview in Chrome

1. Extract the ZIP file into a folder.
2. Open chrome://extensions.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the extracted folder that directly contains manifest.json.
5. Accept Chrome's host-access request for the listed AI sites.
6. Refresh already-open AI-site tabs, then refresh https://scriptnovaa.com/monitor/.
7. Select allowed tabs, choose the AI setting, choose **Chrome window** to show page switches in the recording (or **One browser tab** to record one page), check the required consent boxes, and start. In Chrome’s picker, select the matching Chrome window or tab.

The extension requests tabs, windows, and declarativeNetRequest permissions. It has site access only to ScriptNovaa's MON-itor page and the specific AI-site hosts listed in manifest.json. Remove it from Chrome whenever you no longer want it installed.
