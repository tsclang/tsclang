#include "runtime.h"

typedef struct { String tag; } Res;

static Res Res_new(String t) {
    Res self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Res_free(Res *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static void Res_dispose(Res self) {
    tsc_out_string(self.tag);
    tsc_out_ch('\n');
    Res_free(&self);
}

int main(void) {
    TSC_INIT();
    Res r = Res_new(STR_LIT("bye"));
    Res_dispose(r);
    r = (Res){0};
    tsc_out_str("end\n");
    Res_free(&r);
    return 0;
}
