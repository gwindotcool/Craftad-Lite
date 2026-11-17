const { Writable } = require("stream");

jest.mock("../config/cloudinary", () => jest.fn());

const getCloudinary = require("../config/cloudinary");
const {
    uploadChatAttachments
} = require("../services/chatMediaService");

describe("Chat Media Service", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test("uploads the complete file buffer to Cloudinary", async () => {
        const originalBuffer = Buffer.from([
            0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10,
            0x41, 0x42, 0x43, 0x44
        ]);

        const receivedChunks = [];
        const uploadOptions = {
            folder: "craftad/chat",
            resource_type: "image",
            type: "authenticated"
        };

        const cloudinaryUploadResult = {
            public_id: "craftad/chat/test-image",
            format: "jpg",
            resource_type: "image"
        };

        const mockUploadStream = jest.fn((options, callback) => {
            expect(options).toEqual(uploadOptions);

            return new Writable({
                write(chunk, encoding, done) {
                    receivedChunks.push(Buffer.from(chunk));
                    done();
                },

                final(done) {
                    callback(null, cloudinaryUploadResult);
                    done();
                }
            });
        });

        getCloudinary.mockReturnValue({
            uploader: {
                upload_stream: mockUploadStream
            }
        });

        const file = {
            buffer: originalBuffer,
            mimetype: "image/jpeg",
            size: originalBuffer.length,
            originalname: "test-image.jpg"
        };

        const result = await uploadChatAttachments([file]);

        expect(mockUploadStream).toHaveBeenCalledTimes(1);

        // The stream must receive the complete file, not individual bytes.
        expect(receivedChunks.length).toBe(1);
        expect(Buffer.isBuffer(receivedChunks[0])).toBe(true);
        expect(Buffer.concat(receivedChunks)).toEqual(originalBuffer);

        expect(result).toEqual([
            {
                publicId: "craftad/chat/test-image",
                resourceType: "image",
                format: "jpg",
                mimeType: "image/jpeg",
                size: originalBuffer.length,
                originalName: "test-image.jpg"
            }
        ]);
    });
});
