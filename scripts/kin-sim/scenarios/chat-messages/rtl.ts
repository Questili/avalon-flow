import { backlogScene, web } from "./fixtures.ts";

export default backlogScene("rtl", "Right-to-left message with a date and an English identifier", {
  covers: web("message", "rtl-body"),
  messages: [
    {
      by: "viewer",
      body: "النسخة الجديدة جاهزة للمراجعة. نلتقي يوم الخميس الساعة ٤:٣٠ مع فريق Ambermill.",
    },
  ],
  settle: { text: "النسخة الجديدة جاهزة للمراجعة." },
});
