import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const DB_PATH = path.join(process.cwd(), '_projects_db');
    const pdfPath = path.join(DB_PATH, id, 'document.pdf');

    try {
        await fs.access(pdfPath);
        const buffer = await fs.readFile(pdfPath);

        return new NextResponse(buffer, {
            headers: {
                'Content-Type': 'application/pdf',
                'Content-Disposition': `inline; filename="document.pdf"`
            }
        });
    } catch (err) {
        return NextResponse.json({ error: 'PDF not found' }, { status: 404 });
    }
}
