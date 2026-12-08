#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; String name; int32_t value; } Bag;

static void Bag_free(Bag *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void use(void) {
    Bag *a = tsc_arc_alloc(sizeof(Bag));
    { String _tsc_tmp = tsc_string_concat(STR_LIT("hello"), STR_LIT("!")); tsc_string_release(a->name); a->name = _tsc_tmp; }
    a->value = 42;
    tsc_out_string(a->name);
    tsc_out_ch('\n');
    tsc_out_i32(a->value);
    tsc_out_ch('\n');
    Bag_free(a); tsc_arc_release(a);
}

int main(void) {
    TSC_INIT();
    use();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
