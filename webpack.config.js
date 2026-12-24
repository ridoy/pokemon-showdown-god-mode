const path = require("path");

module.exports = {
  entry: "./src/main.ts",
  output: {
    filename: "bundle.js",
    path: path.resolve(__dirname, "dist"),
    // The content script runs in the page's MAIN world, so the bundle must not
    // leak globals or depend on a module loader. An IIFE keeps everything scoped.
    iife: true,
  },
  resolve: {
    extensions: [".ts", ".js"],
  },
  module: {
    rules: [{ test: /\.ts$/, use: "ts-loader", exclude: /node_modules/ }],
  },
  performance: {
    // @smogon/calc ships a lot of dex data; the resulting bundle is large by design.
    hints: false,
  },
};
