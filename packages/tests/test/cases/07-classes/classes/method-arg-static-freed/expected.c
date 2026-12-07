#include "runtime.h"

typedef struct { String name; } Item;

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Item_stat(Item it) {
    tsc_out_string(it.name);
    tsc_out_ch('\n');
    Item_free(&it);
}

void _tsc_main(void) {
    Item a = Item_new(STR_LIT("x"));
    Item_stat(a);
    a = (Item){0};
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
    Item_free(&a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
