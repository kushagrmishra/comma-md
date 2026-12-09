import { Files } from "files-sdk";
import { neon } from "files-sdk/neon";

const files = new Files({ adapter: neon({ bucket: "comma-md" }) });
const key = "verify/hello.txt";
const payload = "Hello from Neon Object Storage via Files SDK!\n";

await files.upload(key, Buffer.from(payload, "utf8"), {
  contentType: "text/plain",
});

const listed = await files.list({ prefix: "verify/" });
const downloaded = await files.download(key);
const content = await downloaded.text();

console.log("Listed:", JSON.stringify(listed));
console.log("Content:", content.trim());
