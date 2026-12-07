#include "runtime.h"

typedef struct { String name; } Item;

static void Item_free(Item *self);

static String _lambda_0_string(void *_env, Item it) {
    String _lam_ret_0 = it.name;
    Item_free(&it);
    return _lam_ret_0;
}

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void _tsc_main(void) {
    tsc_closure nameOf = {.env = NULL, .fn = (void*)_lambda_0_string};
    String _tmp_1 = ((String (*)(void *, Item))nameOf.fn)(nameOf.env, Item_new(STR_LIT("x")));
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
