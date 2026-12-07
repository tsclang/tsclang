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

static void Item_take(const Item *self, Item it) {
    (void)self;
    tsc_out_string(it.name);
    tsc_out_ch('\n');
    Item_free(&it);
}

void _tsc_main(void) {
    Item a = Item_new(STR_LIT("b"));
    Item b = Item_new(STR_LIT("q"));
    Item_take(&a, b);
    b = (Item){0};
    Item_free(&b);
    Item_free(&a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
