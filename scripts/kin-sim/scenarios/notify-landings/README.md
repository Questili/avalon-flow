# Notification landing replay

This is a manual audit fixture, not a catalogue pose. It creates real events in
the named **notif** instance and reads that instance’s outbound APNs capture;
it does not shape RPCs or inject a notification into iOS.

1. Start a fresh, local lifecycle instance named **notif** and the managed
   branded Metro from the [iPhone runbook](../../phone/ios.md). Open only your
   assigned iPhone via Device panel; use its bound launcher throughout.
2. With the owner paired, run these from the source checkout:

   ```sh
   node scripts/kin-sim/scenarios/notify-landings/replay.ts comments
   node scripts/kin-verify.ts --instance notif clock advance 2m
   node scripts/kin-sim/scenarios/notify-landings/replay.ts payloads 'commented on 6 tasks'
   ```

   Use a fixture workday outside quiet hours. The six creates use the same
   teammate and the six comments go into one sender/recipient burst. Run
   **single-comment** separately, outside the half-hour ring cap. **message**
   sends an invented direct message (optionally supply words with a fixture
   record key). **device** links an invented second device for the teammate,
   so use that teammate to open its alert. **task-event** supports **give**,
   **hand-back**, **take KEY**, **nudge KEY**, **project-member** and
   **project-lead**. Use the key of a currently teammate-held fixture task and
   let its assignment burst deliver before taking it back.

3. Use the returned payload, not an invented route. Prefix its path with
   the development scheme. For chat alerts with a subject, follow the app’s
   notification decoder: a message ID anchors the chat; a record opens over
   the chat. A path replay does not test APNs delivery or notification buttons.
4. With the bound launcher already on the settled route, take a picture
   outside the checkout using **replay.ts capture /absolute/file.png**. It
   retains the screenshot only after the host-name audit. Record Back as well
   as the screen. Restore settings, disconnect only the fixture and bring
   **notif** down as in the runbook.
