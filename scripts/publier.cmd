@echo off
rem One double-click from the Windows session that holds the WolfGuard keys: site, API, and removal of the old market robot.
setlocal
cd /d "%~dp0.."

if not exist "%LOCALAPPDATA%\WolfGuardWeb\private\site-access.json" (
  echo Cette session Windows n'a pas les cles de WolfGuard. Rien n'a ete modifie.
  goto :stop
)
if not exist "server\standalone\wrangler.toml" (
  echo Il manque server\standalone\wrangler.toml. Rien n'a ete modifie.
  goto :stop
)

echo === 1/4 Recuperation du code
git pull --ff-only || goto :fail
echo === 2/4 Construction du site, tests, controle
node scripts/build-web.mjs || goto :fail
node scripts/run-tests.mjs node || goto :fail
node scripts/check-publication.mjs || goto :fail
echo === 3/4 Publication du site
git add docs app || goto :fail
git diff --cached --quiet || git commit -m "Publication du site" || goto :fail
git push origin main || goto :fail
echo === 4/4 Publication du serveur
cd server\standalone
call npx.cmd --yes wrangler@latest deploy || goto :fail
echo === Arret de l'ancien robot Marche (repondre y ; une erreur ici veut dire qu'il est deja supprime)
call npx.cmd --yes wrangler@latest delete --name wolfguard-marche
echo.
echo Termine. Le site se met a jour dans quelques minutes.
pause
exit /b 0

:fail
echo.
echo ECHEC a l'etape ci-dessus : les etapes suivantes n'ont pas ete faites. Copie le message et envoie-le.
:stop
pause
exit /b 1
