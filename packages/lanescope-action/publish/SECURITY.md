# Security Policy

This repository is a release mirror of `packages/lanescope-action` in [selcukc34/lanescope](https://github.com/selcukc34/lanescope). Security fixes go into the latest release; the major tag (`v1`) follows it.

## Reporting a vulnerability

Please **do not** open a public issue, discussion or pull request for a security problem.

Report it privately through the private vulnerability reporting of the source repository:

1. Go to the [Security tab of selcukc34/lanescope](https://github.com/selcukc34/lanescope/security).
2. Click **Report a vulnerability**.
3. Name lanescope-action and its version, describe the issue and how to reproduce it.

**Do not attach customer `.twx` exports or other confidential files.** If a file is needed to reproduce the problem, build a minimal one that holds no customer data, or describe its structure.

## Scope

Issues of particular interest:

- a way for a pull request's files to make the action write to the repository, run code or reach the token;
- the token reaching a log, a file or the comment, or a script's code reaching the pull request comment;
- crafted `.twx` files that exhaust memory or CPU despite the size limits;
- script execution or network access from the HTML report (Content Security Policy bypass).
