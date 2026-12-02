#include "runtime.h"

typedef struct { bool ok; union { int32_t value; String error; }; } Res_i32_string;

static void Res_i32_string_free(Res_i32_string *self) {
    if (!self) return;
    if (!self->ok) { tsc_string_release(self->error); }
}

int main(void) {
    TSC_INIT();
    Res_i32_string r = { .ok = true, .value = 42 };
    if (r.ok) {
        tsc_out_i32(r.value);
        tsc_out_ch('\n');
    }
    Res_i32_string_free(&r);
    return 0;
}
