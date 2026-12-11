# Privacy and optional services

Llaquetian Get Single File processes pages in Firefox. By default Firefox saves each archive on your computer. The extension can request resources referenced by the page, including images, fonts and frames that the page has not displayed yet.

## What leaves your computer

- If you choose a remote destination such as GitHub, WebDAV, Amazon S3, a form upload or a Model Context Protocol server, the extension sends the saved page to the service you configure. SingleFile Companion hands the page to a separate program on your computer.
- If you enable settings synchronization, Firefox synchronizes the extension settings through your browser account.
- If you enable proof of existence, the extension sends Woleet a SHA-256 hash of the saved page.
- A debug report can contain private messages, addresses and images. The extension copies the report to your clipboard with your permission. Review the report before sharing any part of it.

## Updating from an earlier version

Starting with version 1.47.0.1, the fork no longer connects to Google Drive or Dropbox. It clears the old sign-in records from its own local storage and from synchronized settings when synchronization is enabled. The extension makes no request to either service to revoke access. You can review previous authorizations in your account settings at each service. The original SingleFile extension keeps its own settings.

Last updated December 11, 2026. [Revision history](https://github.com/AlfredoLlaquet/Llaquetian-Get-Single-File/commits/main/privacy.md)
