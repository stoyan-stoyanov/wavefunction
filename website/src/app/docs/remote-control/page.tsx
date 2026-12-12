import { A, DocFooter, DocHeader, H2, List, P, UI } from "@/components/docs";
import { docMetadata } from "@/lib/docs";

export const metadata = docMetadata(
  "/docs/remote-control",
  "Remote Control",
  "Pair your phone or tablet with Wavefunction, follow a task, send a message and review changes from anywhere.",
);

export default function Page() {
  return (
    <article>
      <DocHeader
        title="Remote Control"
        lede="Follow a task from your phone while it runs on your computer. Remote Control is an opt-in beta in Wavefunction 0.8.0."
        updated="December 12, 2026"
      />
      <H2 id="pair">Pair a device</H2>
      <P>
        Keep your computer awake with Wavefunction open. Each device can see all your projects and
        chats, including future and archived chats. Only pair a device you trust.
      </P>
      <List>
        <li>On your computer, turn on <UI>Settings → Remote Control</UI> and choose <UI>Add a device</UI>.</li>
        <li>On your phone, open <A href="https://remote.wavefunction.si">Wavefunction Remote</A> and tap <UI>Scan QR code</UI>.</li>
        <li>Choose <UI>Remember this device</UI> for passkey access later, or <UI>Connect once</UI> for this tab only.</li>
        <li>Compare the six digits on both devices. Confirm on your computer only if they match.</li>
      </List>
      <H2 id="use">Continue a chat</H2>
      <P>
        Choose a project and a chat. Use the pencil to send a message. Scroll up for file changes.
        Code mode can edit files within the chat’s permissions. Commands, connectors and approvals
        stay on the computer. Model charges still apply. Review edits before running code.
      </P>
      <H2 id="install">Add to your Home Screen</H2>
      <P>
        Choose <UI>Install Wavefunction</UI> under Projects. On iPhone and iPad, use Safari’s
        <UI> Share → Add to Home Screen</UI>. If the installed app opens to the pairing screen,
        scan a fresh code inside it. It may store its pairing separately from the browser.
      </P>
      <H2 id="disconnect">Disconnect or remove a lost device</H2>
      <P>
        On your phone, <UI>Settings → Disconnect</UI> locks a remembered device or ends a one-time
        session. On your computer, turn Remote Control off to disconnect everyone, then use the
        device’s <UI>••• → Remove device</UI> menu. Tasks already running continue until stopped.
      </P>
      <H2 id="reconnect">If you lose the connection</H2>
      <P>
        Check that both devices are online and your computer is awake. Return to the original tab
        after switching apps. If it was discarded, scan again or use your passkey. Check the chat
        before resending an interrupted message. Invitations last two minutes.
      </P>
      <P>Read about <A href="/docs/privacy#remote">remote access and privacy</A>.</P>
      <DocFooter path="/docs/remote-control" />
    </article>
  );
}
