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

void take_Item(Item it) {
    tsc_out_string(it.name);
    tsc_out_ch('\n');
    Item_free(&it);
}

void pass_Item(Item a) {
    take_Item(a);
    a = (Item){0};
    Item_free(&a);
}

void _tsc_main(void) {
    pass_Item(Item_new(STR_LIT("x")));
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
