# Spec Delta

## Purpose

Lets the admin cut short, shaped, J-branded MP4 clips out of the guest videos, to download and post as reels or
stories, without leaving the app.

## ADDED Requirements

### Requirement: Clips are admin-only
Only users with the admin role SHALL be able to open the Clips page, read the clip list, start, download or delete a
clip. Guests and members SHALL NOT see the page, its navigation entry, or any clip.

#### Scenario: Member calls the clips service
- **WHEN** a signed-in member or guest calls any clips action
- **THEN** the request is refused with 403 and no clip data is returned

#### Scenario: Admin opens the page
- **WHEN** the admin opens Admin and selects the Clips tab
- **THEN** the Clips page shows the guest video picker and the clip list

### Requirement: Admin picks a clip start
The admin SHALL pick a guest video, play it, and pick only a start. The clip SHALL run 90 seconds from the start, or
to the end of the video when that comes sooner; the page SHALL show the clip length and where it ends, and SHALL not
allow Make clip when less than 1 second is left after the start.

#### Scenario: Fixed length
- **WHEN** the admin picks a start at 10:00 in a 78-minute video
- **THEN** the page shows a 1:30 clip ending at 11:30, and Make clip cuts 10:00 to 11:30

#### Scenario: Near the end of the video
- **WHEN** the admin picks a start 40 seconds before the video ends
- **THEN** the page shows a 0:40 clip that ends where the video ends

#### Scenario: Server rejects an invalid range
- **WHEN** a create request arrives with an end before the start, a length over 90 seconds, or an end past the
  video's length
- **THEN** the service refuses it with 400 and a plain reason, and no job starts

### Requirement: Admin previews the selection
The page SHALL play the clip's range on a loop so the admin can check it before making the clip, and SHALL show how
the chosen shape (and crop) will frame it, moving with the video while it plays.

#### Scenario: Loop preview
- **WHEN** the admin presses Preview clip
- **THEN** playback starts at the start and jumps back to it on reaching the clip's end until stopped, and the framing
  preview plays along

### Requirement: Clip shapes
Each clip SHALL be made in one shape: Vertical 9:16 Fit (1080×1920, default), Square 1:1 Fit (1080×1080) or Wide 16:9
(1920×1080). In the Fit shapes the whole source frame (or the admin's crop) SHALL be visible, centred, with a blurred, darkened
copy of it filling the empty area. Nothing SHALL be cut away unless the admin crops.

#### Scenario: Default shape
- **WHEN** the admin makes a clip without changing the shape
- **THEN** the MP4 is 1080×1920 with the full 16:9 picture centred and a blurred fill above and below it

#### Scenario: Wide shape
- **WHEN** the admin chooses Wide 16:9
- **THEN** the MP4 is 1920×1080 with the original frame and no blurred fill

### Requirement: Crop to part of the picture
The admin SHALL be able to choose a rectangle of the picture instead of the whole frame. The clip then shows only that
rectangle, fitted into the chosen shape with a blurred copy of the rectangle filling any gap. A "Fill the screen"
action SHALL snap the rectangle to the shape's ratio so it fills the clip with no fill. The rectangle stays fixed for
the whole clip and SHALL cover at least a tenth of the frame's width and height.

#### Scenario: Crop a phone screen into a vertical clip
- **WHEN** the admin draws a rectangle around a phone recording in the middle of a widescreen frame and makes a
  vertical clip
- **THEN** the MP4 is 1080×1920 showing only that rectangle, scaled to the full width, with a blur of the rectangle
  above and below instead of the original frame's border

#### Scenario: Fill the screen
- **WHEN** the admin presses Fill the screen with the vertical shape chosen
- **THEN** the rectangle takes the 9:16 ratio inside its current area and the clip has no blurred fill

#### Scenario: Server rejects a bad rectangle
- **WHEN** a create request carries a rectangle outside the frame or smaller than a tenth of it
- **THEN** the service refuses it with 400 and a plain reason

### Requirement: Clip branding
Every clip SHALL carry a small J logo in the top-left corner for its whole length and SHALL carry no captions,
subtitles, titles or other text.

#### Scenario: Logo placement
- **WHEN** a clip finishes in any shape
- **THEN** the J logo is visible in the top-left corner, inset from both edges, and no other overlay is added

### Requirement: Clip output format
Each clip SHALL be an MP4 with H.264 video and AAC audio, playable on iPhone, Android and the Instagram/TikTok
uploaders, with the source audio kept and its length matching the clip's range to within half a second. The cut SHALL
read the best file Bunny has (the uploaded original when kept, else the 1080p MP4) and encode for quality (x264 slow,
CRF 17, sharp scaling) while keeping a 90-second clip under the 50 MB file limit.

#### Scenario: Size limit
- **WHEN** the admin makes a 90-second clip of the busiest footage
- **THEN** the file stays under 50 MB

#### Scenario: Audio and length
- **WHEN** the admin makes a 30-second clip from a video with sound
- **THEN** the downloaded MP4 lasts 30 ± 0.5 seconds and has the sound of that part of the video

### Requirement: Clips are made in the background
Making a clip SHALL not block the page. Each clip SHALL show one state: waiting, making, ready or failed. A failed
clip SHALL show a plain reason and SHALL be removable. A clip still unfinished after 20 minutes SHALL be marked failed.
At most 3 clips SHALL be unfinished at once.

#### Scenario: Clip becomes ready
- **WHEN** the admin presses Make clip and the job succeeds
- **THEN** the clip appears as waiting, then making, then ready with a Download button, without reloading the page

#### Scenario: Too many at once
- **WHEN** 3 clips are waiting or making and the admin presses Make clip again
- **THEN** the service refuses with a message to wait for one to finish

#### Scenario: Job never reports back
- **WHEN** a clip has been waiting or making for more than 20 minutes
- **THEN** it is shown as failed with the reason that the job did not finish

### Requirement: Clip download
A ready clip SHALL download as an MP4 file named after the video title, the start time and the shape, through a link
that only the admin receives and that stops working within an hour.

#### Scenario: Download name
- **WHEN** the admin downloads a vertical clip of "he1kyo" starting at 12:30
- **THEN** the file is named like `he1kyo-12m30s-vertical.mp4`

### Requirement: Clips expire after 7 days
Each clip SHALL be deleted, file and record, 7 days after it was made. The list SHALL show when each clip will be
removed. The admin SHALL be able to delete a clip sooner.

#### Scenario: Automatic removal
- **WHEN** a clip is more than 7 days old
- **THEN** its file is deleted from storage and it no longer appears in the list

#### Scenario: Manual delete
- **WHEN** the admin deletes a ready clip
- **THEN** its file and record are removed and its old download link no longer works

### Requirement: Clip jobs hold no lasting credentials
The cutting job SHALL receive only what one clip needs: a source link that expires within 2 hours, a one-time upload
link for that clip's file, and a one-time token to report the result. It SHALL hold no database or Bunny key, and a
token SHALL be refused once used or after its clip finished.

#### Scenario: Reused job token
- **WHEN** a job token that already reported a result is sent again
- **THEN** the service refuses it and the clip is unchanged
