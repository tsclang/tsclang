#include "runtime.h"

typedef struct { String msg; } Logger;

static void Logger_free(Logger *self) {
    if (!self) return;
    tsc_string_release(self->msg);
}

static Logger logger = { .msg = STR_LIT("n") };

void add_string(String s) {
    { String *_tsc_ptr_0 = &(logger.msg); String _tsc_tmp = s; tsc_string_release(*_tsc_ptr_0); *_tsc_ptr_0 = _tsc_tmp; }
}

void _tsc_main(void) {
    add_string(STR_LIT("!"));
    tsc_out_string(logger.msg);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    Logger_free(&logger);
    _tsc_main();
    return 0;
}
