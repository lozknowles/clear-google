const prompt = process.argv.slice(2).join(" ");
if (/username/i.test(prompt)) {
  process.stdout.write(process.env.GIT_AUTH_USERNAME ?? "oauth2");
} else {
  process.stdout.write(process.env.GIT_AUTH_TOKEN ?? "");
}
