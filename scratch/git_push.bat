@echo off
echo ==============================================
echo  StudyIDE Git Push Automation Script
echo ==============================================
echo.
echo 1. Staging changed files (git add) ...
git add .
echo.
echo 2. Creating commit (git commit) ...
git commit -m "feat: implement token tracking and user tracking system with Supabase"
echo.
echo 3. Uploading to remote repository (git push) ...
git push
echo.
echo ==============================================
echo  Git Push Completed!
echo ==============================================
