#include "runtime.h"

typedef struct { int32_t v; String tag; } Box;

static void Box_free(Box *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

int main(void) {
    TSC_INIT();
    Box b = { .v = 7, .tag = STR_LIT("box") };
    tsc_out_i32(b.v);
    tsc_out_ch('\n');
    tsc_out_string(b.tag);
    tsc_out_ch('\n');
    Box_free(&b);
    return 0;
}
