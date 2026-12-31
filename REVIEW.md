# Yama Ai v1.1.5 Beta — archive, not delete

## Changes
- In the main chat list (sidebar, Search > Chats/results, opened-chat header menu) the row action is now "Archive" ("В архив") with an archive icon — it only moves the chat to the archive, with the existing undo bar. It never deletes permanently.
- "Delete forever" ("Удалить навсегда") is visible only for archived chats. It opens a confirmation dialog: "Delete this chat?" / "The chat will be permanently deleted from the archive. It can't be restored." / red "Yes, delete" / "No, cancel" / X. Confirming purges the chat; cancelling keeps it in the archive.
- The "Chat moved to archive" bar can be swiped sideways (left or right, >70px) to dismiss it quickly without undoing the archive. A click on "Undo" right after a swipe is ignored.
- Search chat rows now also have the "..." menu, with the same archive/delete rules.
- Legacy `renderHistory` no longer permanently deletes: it skips archived chats and its button archives.

## Scope
No AI/backend changes. Chat storage format unchanged (`archived` / `archivedAt`).

## Validation
JavaScript syntax checked; mobile browser test with seeded chats: main-list menu shows Archive (Delete hidden), archiving keeps the chat with `archived=true`, swipe dismisses the undo bar without restoring, archive menu shows Delete forever + Restore (Archive hidden), confirmation dialog cancels safely and confirms the purge. Screenshots saved outside the repo.
