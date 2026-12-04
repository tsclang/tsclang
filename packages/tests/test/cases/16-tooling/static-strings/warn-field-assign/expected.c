#include "runtime.h"

typedef struct { String msg; } Logger;

static void Logger_free(Logger *self) {
    if (!self) return;
    tsc_string_release(self->msg);
}

static Logger logger = { .msg = STR_LIT("") };

void note_string(String s) {
    { String _tsc_tmp = tsc_string_concat(STR_LIT("note: "), s); tsc_string_retain(_tsc_tmp); tsc_string_release(logger.msg); logger.msg = _tsc_tmp; }
}

void _tsc_main(void) {
    note_string(STR_LIT("x"));
    tsc_out_string(logger.msg);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    Logger_free(&logger);
    _tsc_main();
    return 0;
}
