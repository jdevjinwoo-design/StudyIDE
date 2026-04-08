import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const pdfPath = path.join(process.cwd(), '_projects_db', id, 'document.pdf');

  try {
    const fileBuffer = await fs.readFile(pdfPath);
    return new NextResponse(fileBuffer, {
      headers: {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (error) {
    console.error("PDF Read Error:", error);
    return NextResponse.json({ error: 'PDF not found' }, { status: 404 });
  }
}
