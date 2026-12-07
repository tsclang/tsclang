#include "runtime.h"

typedef struct { String name; } Item;

static void Item_free(Item *self);

static Item _lambda_0_Item(void *_env, Item it) {
    return it;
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
    tsc_closure pass = {.env = NULL, .fn = (void*)_lambda_0_Item};
    Item b = ((Item (*)(void *, Item))pass.fn)(pass.env, Item_new(STR_LIT("x")));
    tsc_out_string(b.name);
    tsc_out_ch('\n');
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
    Item_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
