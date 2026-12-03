const { app } = require("./00-requires.cjs");


app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
