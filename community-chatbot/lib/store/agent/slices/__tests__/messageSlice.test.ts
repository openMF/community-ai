/**
 * @jest-environment node
 */

import { create } from 'zustand';

import {
  createMessageSlice,
  MAX_HISTORY_MESSAGES,
  messageSlice,
} from '@/lib/store/agent/slices/messageSlice';
import { Message } from '@/types/chat/types';

jest.mock('@/lib/firestore', () => ({
  updateConversation: jest.fn().mockResolvedValue(undefined),
}));

type TestStore = messageSlice & {
  chats: [];
  currentUser: { uid: string };
};

// Only the state sendMessage reads: no Firebase auth or conversation loading.
const makeStore = (messages: Message[]) => {
  const store = create<TestStore>()((set, get, api) => ({
    chats: [],
    currentUser: { uid: 'user-1' },
    ...createMessageSlice(set as never, get as never, api as never),
  }));
  store.setState({ messages });
  return store;
};

const message = (
  id: string,
  role: Message['role'],
  content: string
): Message => ({ id, role, content, timestamp: 1 });

const sentMessages = (fetchMock: jest.Mock): Message[] =>
  JSON.parse(fetchMock.mock.calls[0][1].body).messages;

describe('sendMessage', () => {
  let fetchMock: jest.Mock;

  // A streamed reply as /api/chat sends it: one chunk of text, then the end.
  const streamed = (text: string) => {
    const chunks = [new TextEncoder().encode(text)];
    return {
      body: {
        getReader: () => ({
          read: async () =>
            chunks.length
              ? { done: false, value: chunks.shift() }
              : { done: true, value: undefined },
        }),
      },
    };
  };

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue(streamed('Sure.'));
    global.fetch = fetchMock;
  });

  it('sends the conversation so far, so a follow-up has its context', async () => {
    const store = makeStore([
      message('q1', 'user', 'How do I install Mifos X?'),
      message('a1', 'assistant', 'Use the Docker compose file.'),
    ]);

    await store.getState().sendMessage('chat-1', 'general', 'And on Windows?');

    const sent = sentMessages(fetchMock);
    expect(sent.map((m) => m.content)).toEqual([
      'How do I install Mifos X?',
      'Use the Docker compose file.',
      'And on Windows?',
    ]);
    expect(sent[2].role).toBe('user');
  });

  it('leaves out the empty placeholder of a reply that never came', async () => {
    const store = makeStore([
      message('q1', 'user', 'How do I install Mifos X?'),
      message('a1', 'assistant', ''),
    ]);

    await store.getState().sendMessage('chat-1', 'general', 'Hello?');

    expect(sentMessages(fetchMock).map((m) => m.id)).not.toContain('a1');
  });

  it(`sends at most the last ${MAX_HISTORY_MESSAGES} messages`, async () => {
    const store = makeStore(
      Array.from({ length: 30 }, (_, i) =>
        message(`m${i}`, i % 2 ? 'assistant' : 'user', `Message ${i}`)
      )
    );

    await store.getState().sendMessage('chat-1', 'general', 'Latest question');

    const sent = sentMessages(fetchMock);
    expect(sent).toHaveLength(MAX_HISTORY_MESSAGES);
    expect(sent[sent.length - 1].content).toBe('Latest question');
    expect(sent[0].content).toBe('Message 11');
  });

  it('still shows the streamed answer after the question', async () => {
    const store = makeStore([]);

    await store.getState().sendMessage('chat-1', 'general', 'Hi');

    expect(store.getState().messages.map((m) => m.content)).toEqual([
      'Hi',
      'Sure.',
    ]);
  });
});
