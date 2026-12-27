---
name: pr-body
description: Draft or update a GitHub pull request body for this repository using .github/pull_request_template.md as the source format.
metadata:
  short-description: Draft PR bodies from the repo template
---

# PR Body

Use this skill when asked to draft, rewrite, or update a pull request body for this repository.

Read `.github/pull_request_template.md` first and preserve its headings and order. Treat template comments as guidance only.

Gather enough context from git, changed files, the existing PR when available, and known test or CI results. Do not invent verification results.

Follow the repository’s language requirements for PR bodies. If none are specified, use the language of the template’s instructions or examples, falling back to its headings. Preserve the original headings even when the body uses a different language.

Keep bullets concrete and relevant to reviewers. For empty notes, translate `- None` into the language of the PR body.

Do not edit the remote PR body unless the user explicitly asks to apply it. When they do, use `gh pr edit --body-file` or another `gh` command that updates the body. Then verify the updated body with `gh pr view`.
