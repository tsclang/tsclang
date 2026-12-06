#include "runtime.h"

typedef struct { TscError _base; int32_t code; } PingErr;
static PingErr PingErr_new(String msg, int32_t code) { PingErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.code = code; return s; }

static void PingErr_free(PingErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void probe(void) {
    PingErr e = PingErr_new(STR_LIT("lost"), 0);
    e.code = 3;
    tsc_out_i32(e.code);
    tsc_out_ch('\n');
    tsc_out_string(e._base.message);
    tsc_out_ch('\n');
    PingErr_free(&e);
}

int main(void) {
    TSC_INIT();
    return 0;
}
