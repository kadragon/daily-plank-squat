import { defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "daily-plank-squat",
		compatibilityDate: "2026-02-01",
		assets: {
			notFoundHandling: "single-page-application",
		},
	},
});
