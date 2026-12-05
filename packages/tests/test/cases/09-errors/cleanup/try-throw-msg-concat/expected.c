#include "runtime.h"

typedef struct { TscError _base; } AppErr;
static AppErr AppErr_new(String msg) { AppErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

static void AppErr_free(AppErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

int main(void) {
    TSC_INIT();
    String _arg_1 = tsc_string_concat(STR_LIT("a"), STR_LIT("b"));
    AppErr _err_0 = AppErr_new(_arg_1);
    tsc_string_release(_arg_1);
    tsc_out_string(_err_0._base.message);
    tsc_out_ch('\n');
    AppErr_free(&_err_0);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
