#include "runtime.h"

typedef struct { int32_t id; } Item;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;
typedef struct { bool has_value; Item *value; int _pool_idx; } opt_ref_Item;

static Item _item_pool[2];
static uint8_t _item_pool_mask = 0;

static opt_ref_Item Item_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_item_pool_mask & ((uint8_t)1 << _i))) {
            _item_pool_mask |= ((uint8_t)1 << _i);
            return (opt_ref_Item){true, &_item_pool[_i], _i};
        }
    }
    return (opt_ref_Item){false, NULL, -1};
}

static void Item_drop(opt_ref_Item i) {
    if (i.has_value) _item_pool_mask &= ~((uint8_t)1 << i._pool_idx);
}

Result_i32_TscError makeSum(void) {
    opt_ref_Item _pool_0 = Item_alloc();
    if (!_pool_0.has_value) {
        return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Item") }};
    }
    opt_ref_Item a = _pool_0;
    a.value->id = 1;
    opt_ref_Item _pool_1 = Item_alloc();
    if (!_pool_1.has_value) {
        return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Item") }};
    }
    opt_ref_Item b = _pool_1;
    b.value->id = 2;
    return (Result_i32_TscError){.ok = true, .value = (int32_t)((uint32_t)a.value->id + (uint32_t)b.value->id)};
    Item_drop(b);
    Item_drop(a);
}

int main(void) {
    TSC_INIT();
    Result_i32_TscError _res_2 = makeSum();
    if (!_res_2.ok) { tsc_panic("E409", _res_2.error.message); }
    tsc_out_i32(_res_2.value);
    tsc_out_ch('\n');
    return 0;
}
