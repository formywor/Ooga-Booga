# MON-itor browser companion preview

This Chrome Manifest V3 extension is required to start a MON-itor browser session. It reads tab titles and website hosts so the student can select allowed tabs. During a session it reports active-tab changes and website hosts to the MON-itor page.

It does not read page contents, cookies, passwords, or browsing history. The website stores the tab timeline and recording locally in the browser. The extension cannot see other browsers, browser profiles, desktop applications, or other devices. The extension and page are client-side software and are not tamper-proof evidence of AI use.

## Install the preview in Chrome

1. Extract `nebula-monitor-extension.zip` into a folder.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the extracted folder that directly contains `manifest.json`.
5. Open or refresh `https://scriptnovaa.com/monitor/`.
6. Select the browser tabs permitted for your session, check the consent boxes, then start.

This development preview requests the `tabs` and `windows` permissions to list browser tabs and observe tab/window changes. Remove the extension from Chrome when you no longer want it installed.
