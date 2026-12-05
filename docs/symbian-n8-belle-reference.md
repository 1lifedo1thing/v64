# Run a Nokia N8 in v86

You can run Nokia Belle Refresh in your browser using your own N8 firmware. Use
Chrome with WebGPU available and open v86 over HTTPS or on `localhost`. To run
v86 on your own computer, follow the [local setup instructions](../README.md#how-to-build-run-and-embed).

## Start the phone

1. In the v86 library, click **New virtual machine…** and choose **Symbian**.
2. Select **Belle Refresh → Nokia N8 (RM-596)**. If you need the firmware,
   choose one stock `111.040.1511` product package for your region from the
   [Nokia N8 firmware collection on Internet Archive](https://archive.org/details/rm-596-firmware).
   For example, product code `0599766` contains Euro 3, `0598797` contains
   mainland Chinese, and `0598998` contains Russian. Import the ZIP, RAR or 7z
   with its original filenames. If assembling your own archive, include the CORE,
   ROFS2 and ROFS3 from one product package and its UDA for factory phone memory.
   You can also select a prebuilt v86 archive for this N8.
3. When you see **Verified firmware 111.040.1511**, click **Next**, name the
   phone and click **Finish** on the summary screen. Select it in the library
   and click **Power on**.
4. Choose your language on the phone. Choosing **English** restarts it once.
   At the Nokia account prompt, tap **Later**, then **Skip**. You can also skip
   the data transfer and email prompts.

On the first boot, Belle can show the wallpaper and the Social widget while
the clock and four shortcuts still show loading rings. Keep the phone running
while Belle registers its widgets and fills in the icons. You can leave the
Nokia account and social networks signed out.

Press **Menu** below the phone screen to open the apps. The first home screen
uses the parrot wallpaper. Its four shortcuts open **Contacts**, **Web**,
**Store** (Ovi Store) and **Maps**, from left to right. The wallpaper and
the last two apps come from the factory phone memory in the firmware archive
(the `.uda.fpsx` file). Earlier VMs created with blank phone memory can show
a black background and two question marks here. To keep that VM and try the factory layout,
create a second N8 from the complete archive. To choose your own wallpaper,
touch and hold an empty spot on the home screen and tap **Change wallpaper**.

## Get online

**Internet via virtual SIM** is on by default for new N8s. The **3G** icon
means the SIM has joined the network. On a fresh N8, Belle already has an
**Internet** destination, but its list of access points is empty. Add a mobile
data access point once before opening **Web**.

1. On the phone, open **Menu → Settings → Connectivity → Settings → Network
   destinations**.
2. If **Internet** shows **No access points**, tap **Access point**. Answer
   **No** to the automatic search, then choose **Mobile data**.
3. Enter `internet` as the name and choose **Internet** as the destination.
   The phone remembers this setting.
4. Open **Web** and visit `http://www.example.org/`. You should see
   **Example Domain**.

If the home screen says **Offline**, select **General** under **Settings →
Profiles**. For an existing N8, you can check **Internet via virtual SIM** in
the v86 library under **Edit settings… → Symbian firmware** while the phone is
powered off.

## Install apps and keep your work

- **Install an app.** With the phone running, click **Send Files…** in the v86
  toolbar, select a Belle `.sis` or `.sisx` package and click **Send files**.
  Choose **Open Installer** and follow the prompts on the phone. To try it,
  use the [v86 Notes sample](../tests/symbian/fixtures/notes-belle-v1.sisx).
- **If Belle says “Expired certificate”.** Power off the N8. In the library,
  open **Edit settings… → Symbian firmware → Date at power on (UTC)**. Choose
  a date when the app's certificate was valid, then power on and install again.
  For Asphalt 6 version 1.01(2), December 4, 2014 works. Choose **E: Mass memory**
  when the installer asks where to put the game. Clear the date field to use
  today's date again on the next cold boot.
- **Start a race in Asphalt 6.** The two opening movies play before the title screen. In the
  garage, tap **Free Race → Nassau → Normal Race**, choose the MINI, then tap
  **Race**. The default controls accelerate automatically. Tap the right side
  of the screen for nitro, or the left side to brake.
- **Find a file.** Open **Files** on the phone. App packages go to
  `E:\INSTALL` and other files go to `E:\Transfer`.
- **Play music.** Send an MP3 or WAV with **Send Files…**, then tap the track
  in **Files → Mass memory → Transfer**. Use the center button to pause or resume.
  If you resumed an N8 suspended in an older version of v86, save your work,
  hold **Phone power** to shut down, then choose **Power on** in the library
  to load the updated audio driver.
- **Pick up where you left off.** Choose **Power → Suspend** before closing
  the tab. Next time, open the same v86 site in the same browser profile,
  select your N8 and click **Resume**. Each phone has its own saved files.

To embed the N8 in your own web page, see the [JavaScript startup example](plan/n8-belle-plan.md#浏览器启动调用约定-new-v86).
