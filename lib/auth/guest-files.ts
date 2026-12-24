import { prisma } from '@/lib/db';
import { createNode } from '@/lib/vfs';
import { buildDocument, type Block } from '@/lib/docs/build';
import { DOC_MIME } from '@/lib/docs/format';

// What a guest finds on the desktop: one file for each of the bigger apps.

const WELCOME: Block[] = [
  { type: 'heading', level: 1, text: 'Welcome to BrowserOS' },
  { type: 'paragraph', text: 'This is a real document: change it, format it, add a comment. It is saved as you type.' },
  { type: 'heading', level: 2, text: 'Things to try' },
  { type: 'tasks', items: [
    'Open guess.py on the desktop and press Run',
    'Open clock.html and press Preview, then change the colors',
    'Open the Terminal and type: python ~/Desktop/guess.py',
    'Drag a file into a folder, or delete it and find it in the Trash',
    'Change the wallpaper in Settings',
  ] },
  { type: 'heading', level: 2, text: 'Good to know' },
  { type: 'paragraph', text: 'You are using a guest desktop. It is deleted after 24 hours, or when you sign out. Choose "Keep my desktop" in the taskbar to turn it into an account with everything on it. With an account you can also add friends, share files and write documents together, make video calls, upload files and browse the web.' },
];

const GUESS = `import random

number = random.randint(1, 100)
tries = 0
print("I am thinking of a number between 1 and 100.")

while True:
    answer = input("Your guess: ")
    if not answer.isdigit():
        print("Please type a number.")
        continue
    tries += 1
    guess = int(answer)
    if guess < number:
        print("Higher!")
    elif guess > number:
        print("Lower!")
    else:
        print(f"Correct! You needed {tries} tries.")
        break
`;

const CLOCK = `<!DOCTYPE html>
<html>
  <head>
    <title>Clock</title>
    <style>
      body { display: grid; place-items: center; height: 100vh; margin: 0; background: #1e1e2e; color: #cdd6f4; font-family: sans-serif; }
      #time { font-size: 15vw; font-weight: 700; color: #89b4fa; }
    </style>
  </head>
  <body>
    <div id="time"></div>
    <script>
      const show = () => { document.getElementById('time').textContent = new Date().toLocaleTimeString(); };
      show();
      setInterval(show, 1000);
    </script>
  </body>
</html>
`;

export async function addGuestFiles(userId: string): Promise<void> {
  const desktop = await prisma.fsNode.findFirst({ where: { ownerId: userId, path: '/home/Desktop', isDeleted: false }, select: { id: true } });
  const parentId = desktop?.id;
  await createNode({ name: 'Start here.bdoc', type: 'FILE', parentId, userId, content: buildDocument(WELCOME), mimeType: DOC_MIME });
  await createNode({ name: 'guess.py', type: 'FILE', parentId, userId, content: GUESS, mimeType: 'text/plain' });
  await createNode({ name: 'clock.html', type: 'FILE', parentId, userId, content: CLOCK, mimeType: 'text/plain' });
}
