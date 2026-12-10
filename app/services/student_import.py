import csv
import io
import re
import zipfile
from datetime import date, datetime
from pathlib import Path

import xlrd
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from xlrd.biffh import XLRDError


IMPORT_FIELDS = (
    "student_id",
    "roll_number",
    "full_name",
    "gender",
    "course",
    "branch",
    "academic_year",
    "admission_year",
    "current_year",
    "semester",
    "division",
    "date_of_birth",
    "college_email",
    "contact_number",
    "address",
    "city",
    "state",
    "pin_code",
    "academic_session",
    "college_name",
)

_HEADER_ALIASES = {
    "student_id": {"studentid", "studentnumber", "admissionnumber", "enrollmentid"},
    "roll_number": {"rollnumber", "rollno", "roll"},
    "full_name": {"fullname", "student", "studentname", "name"},
    "gender": {"gender", "sex"},
    "course": {"course", "program", "programme"},
    "branch": {"branch", "branchcode", "branchname", "department"},
    "academic_year": {"academicyear", "yearofstudy"},
    "admission_year": {"admissionyear", "yearofadmission"},
    "current_year": {"currentyear", "year"},
    "semester": {"semester", "sem"},
    "division": {"division", "section"},
    "date_of_birth": {"dateofbirth", "dob", "birthdate"},
    "college_email": {"collegeemail", "email", "emailaddress"},
    "contact_number": {"contactnumber", "mobile", "mobilenumber", "phone", "phonenumber"},
    "address": {"address", "streetaddress"},
    "city": {"city", "town"},
    "state": {"state", "province"},
    "pin_code": {"pincode", "postalcode", "zipcode"},
    "academic_session": {"academicsession", "session"},
    "college_name": {"collegename", "institution", "institutionname"},
}
_HEADER_TOKEN = re.compile(r"[^a-z0-9]+")
_MAX_ROWS = 10000
_MAX_COLUMNS = 100
_MAX_UNCOMPRESSED_XLSX = 25 * 1024 * 1024
_MAX_PDF_PAGES = 100
_MAX_PDF_TEXT_CHARS = 10 * 1024 * 1024
_PDF_SECTION_HEADING = re.compile(r"\bBRANCH\b.*\b\d+\s+STUDENTS?\b", re.IGNORECASE)


def _cell_text(value):
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _nonempty(values):
    return any(value != "" for value in values)


def _read_csv(file_bytes):
    try:
        text = file_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError("CSV files must use UTF-8 encoding.") from error
    try:
        rows = list(csv.reader(io.StringIO(text, newline="")))
    except csv.Error as error:
        raise ValueError("CSV format is invalid.") from error
    if not rows:
        raise ValueError("The uploaded file is empty.")
    headers = [_cell_text(value) for value in rows[0]]
    if len(headers) > _MAX_COLUMNS:
        raise ValueError("The file can contain at most 100 columns.")
    records = []
    for row_number, row in enumerate(rows[1:], start=2):
        if row_number > _MAX_ROWS + 1:
            raise ValueError("The file can contain at most 10,000 student rows.")
        values = [_cell_text(value) for value in row]
        if _nonempty(values):
            records.append(
                {
                    "sourceRow": row_number,
                    "cells": values,
                    "formulaColumns": [],
                }
            )
    return headers, records


def _read_xlsx(file_bytes):
    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as archive:
            names = set(archive.namelist())
            total_size = sum(item.file_size for item in archive.infolist())
            if (
                "[Content_Types].xml" not in names
                or "xl/workbook.xml" not in names
                or total_size > _MAX_UNCOMPRESSED_XLSX
            ):
                raise ValueError("The XLSX workbook is invalid or too large to process.")
    except zipfile.BadZipFile as error:
        raise ValueError("The XLSX workbook is invalid.") from error

    try:
        workbook = load_workbook(
            io.BytesIO(file_bytes),
            read_only=True,
            data_only=False,
        )
    except (InvalidFileException, OSError, ValueError) as error:
        raise ValueError("The XLSX workbook could not be read.") from error
    try:
        if not workbook.worksheets:
            raise ValueError("The workbook does not contain a worksheet.")
        worksheet = workbook.worksheets[0]
        if worksheet.max_column and worksheet.max_column > _MAX_COLUMNS:
            raise ValueError("The file can contain at most 100 columns.")
        if worksheet.max_row and worksheet.max_row > _MAX_ROWS + 1:
            raise ValueError("The file can contain at most 10,000 student rows.")
        iterator = worksheet.iter_rows()
        header_cells = next(iterator, None)
        if not header_cells:
            raise ValueError("The workbook must contain a header row.")
        if len(header_cells) > _MAX_COLUMNS:
            raise ValueError("The file can contain at most 100 columns.")
        headers = [_cell_text(cell.value) for cell in header_cells]
        records = []
        for row_number, cells in enumerate(iterator, start=2):
            if row_number > _MAX_ROWS + 1:
                raise ValueError("The file can contain at most 10,000 student rows.")
            if len(cells) > _MAX_COLUMNS:
                raise ValueError("The file can contain at most 100 columns.")
            values = []
            formula_columns = []
            for index, cell in enumerate(cells):
                if cell.data_type == "f":
                    formula_columns.append(index)
                    values.append("")
                else:
                    values.append(_cell_text(cell.value))
            if _nonempty(values) or formula_columns:
                records.append(
                    {
                        "sourceRow": row_number,
                        "cells": values,
                        "formulaColumns": formula_columns,
                    }
                )
        return headers, records
    finally:
        workbook.close()


def _read_xls(file_bytes):
    try:
        workbook = xlrd.open_workbook(file_contents=file_bytes, on_demand=True)
    except (XLRDError, OSError, ValueError) as error:
        raise ValueError("The XLS workbook could not be read.") from error
    try:
        if workbook.nsheets < 1:
            raise ValueError("The workbook does not contain a worksheet.")
        worksheet = workbook.sheet_by_index(0)
        if worksheet.ncols > _MAX_COLUMNS:
            raise ValueError("The file can contain at most 100 columns.")
        if worksheet.nrows < 1:
            raise ValueError("The workbook must contain a header row.")
        headers = [_cell_text(worksheet.cell_value(0, column)) for column in range(worksheet.ncols)]
        records = []
        for row_index in range(1, worksheet.nrows):
            if row_index > _MAX_ROWS:
                raise ValueError("The file can contain at most 10,000 student rows.")
            values = [
                _cell_text(worksheet.cell_value(row_index, column))
                for column in range(worksheet.ncols)
            ]
            if _nonempty(values):
                records.append(
                    {
                        "sourceRow": row_index + 1,
                        "cells": values,
                        "formulaColumns": [],
                    }
                )
        return headers, records
    finally:
        workbook.release_resources()


def _split_pdf_line(line):
    value = line.strip()
    if not value:
        return []
    if "|" in value:
        return [cell.strip() for cell in value.strip("|").split("|")]
    if "\t" in value:
        return [cell.strip() for cell in value.split("\t")]
    spaced_cells = re.split(r"\s{2,}", value)
    if len(spaced_cells) > 1:
        return [cell.strip() for cell in spaced_cells]
    if "," in value:
        try:
            return [_cell_text(cell) for cell in next(csv.reader([value], skipinitialspace=True))]
        except csv.Error as error:
            raise ValueError("PDF table row could not be read.") from error
    return [value]


def _read_pdf(file_bytes):
    if b"%PDF-" not in file_bytes[:1024]:
        raise ValueError("The file contents do not match the .pdf extension.")
    try:
        reader = PdfReader(io.BytesIO(file_bytes), strict=True)
    except (PdfReadError, OSError, ValueError) as error:
        raise ValueError("The PDF file could not be read.") from error
    if reader.is_encrypted:
        raise ValueError("Password-protected PDFs cannot be imported.")
    if len(reader.pages) > _MAX_PDF_PAGES:
        raise ValueError("PDF files can contain at most 100 pages.")

    text_lines = []
    text_size = 0
    try:
        for page in reader.pages:
            text = page.extract_text(extraction_mode="layout") or ""
            text_size += len(text)
            if text_size > _MAX_PDF_TEXT_CHARS:
                raise ValueError("The extracted PDF text is too large to process.")
            text_lines.extend(text.splitlines())
    except (PdfReadError, OSError, UnicodeDecodeError) as error:
        raise ValueError("Text could not be extracted from the PDF.") from error

    rows = []
    for source_row, line in enumerate(text_lines, start=1):
        cells = _split_pdf_line(line)
        if not cells or not _nonempty(cells):
            continue
        if len(cells) > _MAX_COLUMNS:
            raise ValueError("The file can contain at most 100 columns.")
        rows.append((source_row, cells))

    header_index = next(
        (
            index
            for index, (_source_row, cells) in enumerate(rows)
            if sum(value is not None for value in suggest_mapping(cells).values()) >= 2
        ),
        None,
    )
    if header_index is None:
        raise ValueError(
            "PDFs must contain selectable text and a student table with column headings."
        )

    headers = rows[header_index][1]
    normalized_headers = tuple(
        _HEADER_TOKEN.sub("", cell.casefold()) for cell in headers
    )
    records = []
    in_footer = False
    for source_row, cells in rows[header_index + 1:]:
        if in_footer:
            continue
        if tuple(_HEADER_TOKEN.sub("", cell.casefold()) for cell in cells) == normalized_headers:
            continue
        if len(cells) == 1:
            single_cell = cells[0].strip()
            if _PDF_SECTION_HEADING.search(single_cell):
                continue
            if single_cell.casefold().startswith("important:"):
                in_footer = True
                continue
        records.append(
            {
                "sourceRow": source_row,
                "cells": cells,
                "formulaColumns": [],
            }
        )
        if len(records) > _MAX_ROWS:
            raise ValueError("The file can contain at most 10,000 student rows.")
    if not records:
        raise ValueError("The PDF contains no student records.")
    branch_column = suggest_mapping(headers)["branch"]
    if branch_column is not None:
        for record in records:
            if (
                branch_column < len(record["cells"])
                and record["cells"][branch_column].strip().upper() == "CSE-DS"
            ):
                record["cells"][branch_column] = "DS"
    return headers, records


def read_student_file(file_bytes, filename):
    extension = Path(filename).suffix.lower()
    if extension == ".csv":
        if file_bytes.startswith((b"PK\x03\x04", b"\xd0\xcf\x11\xe0")):
            raise ValueError("The file contents do not match the .csv extension.")
        return _read_csv(file_bytes)
    if extension == ".xlsx":
        if not file_bytes.startswith(b"PK\x03\x04"):
            raise ValueError("The file contents do not match the .xlsx extension.")
        return _read_xlsx(file_bytes)
    if extension == ".xls":
        if not file_bytes.startswith(b"\xd0\xcf\x11\xe0"):
            raise ValueError("The file contents do not match the .xls extension.")
        return _read_xls(file_bytes)
    if extension == ".pdf":
        return _read_pdf(file_bytes)
    raise ValueError("Choose an Excel (.xlsx or .xls), CSV, or PDF file.")


def suggest_mapping(headers):
    normalized_headers = [
        _HEADER_TOKEN.sub("", header.casefold()) for header in headers
    ]
    mapping = {}
    for field in IMPORT_FIELDS:
        aliases = _HEADER_ALIASES[field] | {
            _HEADER_TOKEN.sub("", field.casefold())
        }
        mapping[field] = next(
            (
                index
                for index, header in enumerate(normalized_headers)
                if header in aliases
            ),
            None,
        )
    return mapping


def validate_mapping(mapping, headers):
    if not isinstance(mapping, dict):
        raise ValueError("Column mapping must be an object.")
    if len(headers) > _MAX_COLUMNS:
        raise ValueError("The file can contain at most 100 columns.")
    unknown_fields = set(mapping) - set(IMPORT_FIELDS)
    if unknown_fields:
        raise ValueError("Column mapping contains an unsupported field.")
    normalized = {field: None for field in IMPORT_FIELDS}
    selected_columns = set()
    for field, column in mapping.items():
        if column in (None, ""):
            continue
        if isinstance(column, bool) or not isinstance(column, int):
            raise ValueError("Column mapping values must be valid column numbers.")
        if column < 0 or column >= len(headers):
            raise ValueError("Column mapping refers to a missing header.")
        if column in selected_columns:
            raise ValueError("Each source column can map to only one student field.")
        selected_columns.add(column)
        normalized[field] = column
    return normalized


def map_student_rows(headers, records, mapping):
    result = []
    for record in records:
        values = {}
        formula_fields = []
        for field in IMPORT_FIELDS:
            column = mapping[field]
            if column is None or column >= len(record["cells"]):
                values[field] = ""
                continue
            if column in record["formulaColumns"]:
                formula_fields.append(field)
                values[field] = ""
            else:
                values[field] = record["cells"][column]
        result.append(
            {
                "sourceRow": record["sourceRow"],
                "values": values,
                "formulaFields": formula_fields,
            }
        )
    return result
