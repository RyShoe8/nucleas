import { exchangeCodeForTokens, refreshAccessToken } from '@/lib/google/oauth';

export { exchangeCodeForTokens, refreshAccessToken };


type GoogleCalendarConferenceEntryPoint = {
  entryPointType?: string;
  uri?: string;
  label?: string;
  meetingCode?: string;
};

export type GoogleCalendarEvent = {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  htmlLink?: string;
  recurringEventId?: string;
  recurrence?: string[];
  iCalUID?: string;
  attendees?: { email?: string; responseStatus?: string }[];
  conferenceData?: {
    entryPoints?: GoogleCalendarConferenceEntryPoint[];
    createRequest?: {
      requestId?: string;
      status?: { statusCode?: string };
    };
  };
};

export async function listCalendarEvents(
  accessToken: string,
  calendarId: string,
  timeMin: string,
  timeMax: string
): Promise<GoogleCalendarEvent[]> {
  const events: GoogleCalendarEvent[] = [];
  let pageToken: string | undefined;

  do {
    const url = new URL(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`
    );
    url.searchParams.set('timeMin', timeMin);
    url.searchParams.set('timeMax', timeMax);
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('orderBy', 'startTime');
    url.searchParams.set('maxResults', '250');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw new Error('Failed to list calendar events');
    }
    const data = await res.json();
    events.push(...((data.items || []) as GoogleCalendarEvent[]));
    pageToken = data.nextPageToken;
  } while (pageToken);

  return events;
}

