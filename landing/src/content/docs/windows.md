---
title: Windows desktop setup
description: Install a local Excaliself shortcut on Windows with Docker Desktop. Start it when needed and keep drawings on your computer.
---

Use the Windows helper when you want Excaliself on one PC, rather than on an
always-on server. It creates **Excaliself** and **Stop Excaliself** shortcuts on
your Desktop. The app starts only when you open the first shortcut; stopping it
releases the resources used by the app and Postgres while keeping your drawings.

## Before you start

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and
make sure it can run Linux containers. Then download or clone the Excaliself
repository.

## Install

Open PowerShell in the repository folder and run:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\windows\Install-Excaliself.ps1
```

The installer copies its local configuration to `%LOCALAPPDATA%\Excaliself`,
generates a unique Postgres password and session secret there, and creates the
Desktop shortcuts. It does not change your startup settings.

To use another folder, or skip Desktop shortcuts:

```powershell
.\scripts\windows\Install-Excaliself.ps1 -InstallPath D:\Apps\Excaliself
.\scripts\windows\Install-Excaliself.ps1 -NoDesktopShortcuts
```

## Start and stop

Open **Excaliself** on the Desktop. The first launch downloads the app and
Postgres images, so it can take a few minutes. Later launches start the local
stack and open `http://localhost:3000` in your browser.

When you are finished, open **Stop Excaliself**. It runs `docker compose down`
without `-v`, so your drawings, accounts, and folders remain in the local
Postgres volume. The next launch uses that same data.

You can also quit Docker Desktop after stopping Excaliself to release its
virtual machine's resources. Do not delete the `pgdata` Docker volume unless
you intend to erase every local drawing and account.
