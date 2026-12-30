# Check the browser and the signed-in account first

Several Chrome profiles can be connected to Claude in Chrome at once, each signed in to a different account. The tools
pick one by themselves, and it can be the wrong one. Before the first page of any browser task:

1. **Find out which browsers are connected** with `list_connected_browsers`. When there is more than one and the owner
   has not picked one in this session, ask with AskUserQuestion, and offer the confirmation screen (`switch_browser`)
   so the owner can pick inside Chrome. "Chrome is connected" does not say which one.
2. **Check the signed-in account on a neutral page**, such as `https://myaccount.google.com/email`, before opening
   anything that names a project. For a site with its own login, also check the account that site shows before acting.
3. **Go on only when the account belongs to the task.** A project is opened only in the profile and under the account
   it belongs to.

When the account is the wrong one, stop at once: close the tab you opened and ask. Never try another account slot
(`/u/1/`), switch accounts, sign in or request access to get past it.

Check again after switching browsers.

Why: a page opened in the wrong profile puts a private project into a browser history and an account it does not
belong to, and closing the tab does not take that back.
