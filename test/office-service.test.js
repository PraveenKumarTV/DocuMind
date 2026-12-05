const fs = require('fs/promises');
const os = require('os');
const path = require('path');

let mockEntries = [{ fileName: 'word/document.xml', uncompressedSize: 64 }];
jest.mock('yauzl', () => ({
  open: jest.fn((_filePath, _options, callback) => {
    const zipFile = new (require('events').EventEmitter)();
    let index = 0;
    zipFile.readEntry = () => process.nextTick(() => {
      if (index < mockEntries.length) zipFile.emit('entry', mockEntries[index++]);
      else zipFile.emit('end');
    });
    zipFile.close = jest.fn();
    callback(null, zipFile);
  })
}));
jest.mock('officeparser', () => ({
  parseOfficeAsync: jest.fn(async () => 'Heading\n\nDocument text from the Office file.')
}));

const officeParser = require('officeparser');
const { extractOffice } = require('../backend/services/officeService');

describe('Office document extraction', () => {
  let filePath;
  const previousLimit = process.env.MAX_EXTRACTED_TEXT_CHARS;
  const previousEntriesLimit = process.env.OFFICE_MAX_ZIP_ENTRIES;
  const previousSizeLimit = process.env.OFFICE_MAX_UNCOMPRESSED_MB;

  beforeEach(async () => {
    filePath = path.join(os.tmpdir(), `documind-office-${Date.now()}-${Math.random()}.docx`);
    await fs.writeFile(filePath, Buffer.from('mock office archive'));
    mockEntries = [{ fileName: 'word/document.xml', uncompressedSize: 64 }];
    process.env.MAX_EXTRACTED_TEXT_CHARS = '1000';
    process.env.OFFICE_MAX_ZIP_ENTRIES = '2000';
    process.env.OFFICE_MAX_UNCOMPRESSED_MB = '100';
    officeParser.parseOfficeAsync.mockClear();
  });

  afterEach(async () => {
    await fs.rm(filePath, { force: true });
    if (previousLimit === undefined) delete process.env.MAX_EXTRACTED_TEXT_CHARS;
    else process.env.MAX_EXTRACTED_TEXT_CHARS = previousLimit;
    if (previousEntriesLimit === undefined) delete process.env.OFFICE_MAX_ZIP_ENTRIES;
    else process.env.OFFICE_MAX_ZIP_ENTRIES = previousEntriesLimit;
    if (previousSizeLimit === undefined) delete process.env.OFFICE_MAX_UNCOMPRESSED_MB;
    else process.env.OFFICE_MAX_UNCOMPRESSED_MB = previousSizeLimit;
  });

  test.each(['report.docx', 'slides.pptx', 'budget.xlsx', 'notes.odt', 'data.ods', 'talk.odp'])('extracts text from supported Office format %s', async filename => {
    const text = await extractOffice(filePath, filename);
    expect(text).toContain('Document text from the Office file.');
    expect(officeParser.parseOfficeAsync).toHaveBeenCalledWith(filePath, expect.objectContaining({ newlineDelimiter: '\n' }));
  });

  test('reads CSV as UTF-8 and strips a BOM', async () => {
    await fs.writeFile(filePath, Buffer.from('\uFEFFName,Value\r\nA,10', 'utf8'));
    await expect(extractOffice(filePath, 'data.csv')).resolves.toBe('Name,Value\nA,10');
    expect(officeParser.parseOfficeAsync).not.toHaveBeenCalled();
  });

  test('rejects unsupported legacy Office formats', async () => {
    await expect(extractOffice(filePath, 'legacy.doc')).rejects.toMatchObject({ statusCode: 400 });
    await expect(extractOffice(filePath, 'legacy.xls')).rejects.toMatchObject({ statusCode: 400 });
    await expect(extractOffice(filePath, 'legacy.ppt')).rejects.toMatchObject({ statusCode: 400 });
    expect(officeParser.parseOfficeAsync).not.toHaveBeenCalled();
  });

  test('rejects archives with too many entries before parser execution', async () => {
    process.env.OFFICE_MAX_ZIP_ENTRIES = '1';
    mockEntries = [
      { fileName: 'word/document.xml', uncompressedSize: 64 },
      { fileName: 'word/styles.xml', uncompressedSize: 32 }
    ];
    await expect(extractOffice(filePath, 'report.docx')).rejects.toMatchObject({ statusCode: 413 });
    expect(officeParser.parseOfficeAsync).not.toHaveBeenCalled();
  });

  test('rejects extracted text that exceeds the configured bound', async () => {
    process.env.MAX_EXTRACTED_TEXT_CHARS = '10';
    await expect(extractOffice(filePath, 'report.docx')).rejects.toMatchObject({ statusCode: 413 });
  });
});
